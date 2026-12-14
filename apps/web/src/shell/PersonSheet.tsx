import { useRef, type ReactNode } from "react";
import { erc20Abi, isAddressEqual, type Address } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, usePending } from "../chain";
import { config, TESTNET } from "../config";
import { counting } from "../count";
import { LANGS, setLang, t, useLang, type Lang } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { NAME_SOURCE, type NameSource } from "../names";
import { navigate } from "../router";
import { useMyAnswers } from "../screens/give/deliver";
import { handsFor, useMyHands, useShaken } from "../screens/my/hooks";
import { TID } from "../testids";
import { CopyRow, LogIn, Proof, QuietButton, Row, Sheet, ThemeToggle, money, shortAddress } from "../ui";
import { PersonDisc } from "../ui/PersonDisc";
import { addPasskey, ConnectSheet, disconnectWallet, useWallet, useWalletWords } from "../wallet";
import { askToEnter, doneEntering } from "./person";
import { addPasskeyAside, clearPasskeyNote, PasskeyRow, usePasskeyNote } from "./passkey";
import { OnExplorer } from "./OnExplorer";
import { clearCardLine, MoneyWays } from "./PersonMoney";
import { useLens } from "./lens";
import { LensToggle } from "./LensToggle";
import { hidePerson, type PersonShown } from "./person";
import { readSignals, SignalRows, signalsShown } from "./signals";
import { Section } from "../ui/Sectioned";

/**
 * The sheet of a person: the viewer's own, opened from the header at any time, or anyone else's,
 * opened from their name. One frame for both, so what the site can say about a person stands in
 * one place whoever it is: who they are, then what belongs to them. For someone else that is
 * only the address today; for the viewer it is also the money at that address and what waits for
 * them in the contract, the hands this device raised and passed on, this device's settings, and
 * the way out of the account; for an account whose wallet Privy keeps, also a way to add a passkey
 * (passkey.tsx).
 *
 * It is a layer over the page (ui/Sheet), never a place: opening and closing it moves nothing, so
 * the link this tab holds and a half-written form stay where they were. A row that leads to a
 * screen (the list of hands, what waits) closes the sheet and goes there.
 *
 * Sections that have nothing behind them yet are not drawn: notifications, and what others have
 * said about a person (the signals contract), each get a section here when they exist.
 */
export default function PersonSheet({ shown }: { shown: PersonShown }) {
  const wallet = useWallet();
  useLang();
  const own = wallet.status === "connected" ? wallet.address : undefined;
  const me = shown.who === "me" || (own !== undefined && isAddressEqual(own, shown.address));
  return (
    <Sheet label={t(me ? "common.person.sheet.me" : "common.person.sheet.other")} onClose={close}>
      <div className="ah-person" data-testid={TID.shell.person} data-who={me ? "me" : "other"}>
        {me ? <Me address={own} /> : shown.who === "other" ? <Other address={shown.address} name={shown.name} nameFrom={shown.nameFrom} role={shown.role} /> : null}
      </div>
    </Sheet>
  );
}

/** Closes the sheet; what it said after a press belongs to that visit only. */
function close(): void {
  clearPasskeyNote();
  clearCardLine();
  hidePerson();
}

/** Go to a screen from the sheet: the sheet closes first, so the screen is not left under a layer. */
function go(path: string): void {
  close();
  navigate(path);
}


/** A row that leads to a screen (ui/Rows.tsx): the sheet closes first, so the screen is not left under a layer. */
function RowLink({ to, label, value, testId }: { to: string; label: string; value?: string | undefined; testId?: string }) {
  return (
    <Row
      href={to}
      label={label}
      {...(value !== undefined ? { value } : {})}
      {...(testId ? { testId } : {})}
      onPress={(event) => {
        event.preventDefault();
        go(to);
      }}
    />
  );
}

function Head({ address, title, sub }: { address?: Address | undefined; title: string; sub?: ReactNode }) {
  return (
    <div className="ah-person__head">
      <PersonDisc address={address} size={52} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="ah-person__name">{title}</h2>
        {sub}
      </div>
    </div>
  );
}

// ── The viewer ───────────────────────────────────────────────────────────

function Me({ address }: { address: Address | undefined }) {
  const wallet = useWallet();
  const words = useWalletWords();
  const note = usePasskeyNote();
  return (
    <>
      <Head
        address={address}
        title={t("common.person.me")}
        // Being in needs no words: the money and the way out below say it.
        {...(address ? {} : { sub: <span className="ah-label">{t("common.person.loggedOut")}</span> })}
      />
      {address ? null : (
        // The way in opens over the page, not over this sheet (shell/person.ts `askToEnter`).
        <LogIn testId={TID.shell.personLogIn} onPress={askToEnter} className="self-start" />
      )}

      {/* Only an account whose wallet Privy keeps has a count (wallet/state.ts `passkeys`). */}
      {address && wallet.passkeys !== undefined ? <PasskeyRow passkeys={wallet.passkeys} note={note} onAdd={() => void addPasskeyAside(addPasskey)} /> : null}

      {address ? <Money address={address} /> : null}
      <Hands address={address} />
      {address ? <Signals address={address} facts={false} /> : null}
      <Settings />

      {address ? (
        <Row
          label={words.logOut}
          testId={TID.shell.personLogOut}
          onPress={() => {
            void disconnectWallet();
            close();
          }}
        />
      ) : null}
    </>
  );
}

/** The token every screen of this build counts in (the raise screen picks it the same way). */
const TOKEN = config.tokens.find((token) => token.kind === "usdc") ?? config.tokens.find((token) => token.kind === "usd") ?? config.tokens[0];

/**
 * The money at the viewer's address, read from the token itself on every block, and what the
 * contract holds for them (`pending`: a thank-you that could not be delivered at once), which
 * leads to the screen that takes it, then the two ways money comes and goes (shell/PersonMoney.tsx).
 * Nothing is claimed while the network can't be read.
 */
function Money({ address }: { address: Address }) {
  const lang = useLang();
  const lens = useLens();
  const held = useBlockRead(TOKEN ? `person:${config.chain.id}:${TOKEN.address}:${address}` : undefined, async () => {
    const client = clientOf(config.chain.id);
    const [amount, decimals] = await Promise.all([
      client.readContract({ address: TOKEN!.address, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
      client.readContract({ address: TOKEN!.address, abi: erc20Abi, functionName: "decimals" }),
    ]);
    return { amount, decimals };
  });
  const waiting = usePending(CANONICAL_CORE, TOKEN?.address, address);
  if (!TOKEN) return null;
  const decimals = held.data?.decimals;
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.money")}>
      <p className="ah-person__sum" data-testid={TID.shell.personBalance} data-value={held.data?.amount.toString() ?? ""}>
        {held.data ? money(held.data.amount, held.data.decimals, lang) : held.error ? "—" : "…"}
      </p>
      {/* Which dollars and where: said for money that is worth something. That a build runs on a
          test network is the page's own band, said once for every screen. */}
      {held.error && !held.data ? (
        <p className="ah-label m-0">{t("common.person.money.unread")}</p>
      ) : TESTNET ? null : (
        <p className="ah-label m-0">{t("common.person.money.real", { network: chainName(config.chain), symbol: TOKEN.symbol })}</p>
      )}
      {/* Where money from elsewhere is sent: the address, short in the calm view, whole under the lens. */}
      <div data-testid={TID.shell.personAddress} data-value={address}>
        <CopyRow value={address} {...(lens ? {} : { display: shortAddress(address) })} />
      </div>
      {lens ? <p className="ah-meta ah-meta--exact m-0 break-all">{`${TOKEN.symbol} ${TOKEN.address}.balanceOf(${address})${held.data ? ` = ${held.data.amount.toString()}` : ""}`}</p> : null}
      {waiting.data !== undefined && waiting.data > 0n && decimals !== undefined ? (
        <RowLink to="/waiting" label={t("common.word.waitingForYou")} value={money(waiting.data, decimals, lang, { cents: true })} testId={TID.shell.personWaiting} />
      ) : null}
      <MoneyWays address={address} token={TOKEN} held={held.data?.amount} />
    </Section>
  );
}

/**
 * What this device knows of the viewer's hands. The raised ones are counted as their list shows
 * them (screens/my/hooks.ts `handsFor`): the account's own when one is in, all of the device's
 * when nobody is. What was passed on and answered here belongs to no account.
 */
function Hands({ address }: { address: Address | undefined }) {
  const raised = useMyHands();
  const shaken = useShaken();
  const sent = useMyAnswers().entries;
  const count = (loaded: { status: string; value?: unknown[] }) => (loaded.status === "ok" && loaded.value ? String(loaded.value.length) : undefined);
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.hands")}>
      <RowLink to="/my/raised" label={t("common.person.hands.raised")} value={raised.status === "ok" ? String(handsFor(raised.value, address).mine.length) : undefined} testId={TID.shell.personHands} />
      {shaken.status === "ok" && shaken.value.length > 0 ? <RowLink to="/my/shaken" label={t("common.person.hands.shaken")} value={count(shaken)} /> : null}
      {/* Like the row above: the answers this device sent stand here only when there are some. */}
      {sent.length > 0 ? <RowLink to="/my/given" label={t("common.person.hands.given")} value={String(sent.length)} /> : null}
      <RowLink to="/raise" label={t("common.word.raise")} testId={TID.shell.personRaise} />
    </Section>
  );
}

/**
 * This device's settings: the same three the page's edges carry, here with their names, and in a
 * build that counts (count.ts) one line on what leaves this device for it; nothing
 * else (what the settings are and why stands at the page's foot). The theme
 * and the lens are the footer's own glyphs (one glyph for one thing, wherever it is), so a person
 * who knows them there knows them here; the language is a choice of words.
 */
function Settings() {
  const lang = useLang();
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.settings")}>
      <div className="ah-person__row">
        <span id="person-language">{t("common.language")}</span>
        <span role="group" aria-labelledby="person-language" className="ah-person__choice">
          {LANGS.map((code: Lang) => (
            <button key={code} type="button" lang={code} aria-pressed={lang === code} onClick={() => void setLang(code)}>
              {t(`common.language.${code}`)}
            </button>
          ))}
        </span>
      </div>
      <div className="ah-person__row">
        <span>{t("common.person.settings.theme")}</span>
        <ThemeToggle className="ah-person__glyph" />
      </div>
      <div className="ah-person__row">
        <span>{t("common.person.settings.lens")}</span>
        <LensToggle testId={TID.shell.personLens} className="ah-person__glyph" />
      </div>
      {counting() ? (
        <p className="ah-label m-0" data-testid={TID.shell.personCounts}>
          {t("common.person.counts")}
        </p>
      ) : null}
    </Section>
  );
}

// ── Someone else ─────────────────────────────────────────────────────────

/**
 * Anyone but the viewer. The site knows a person by their address and by nothing else, and says
 * so; a name is one the account already has elsewhere, and the sheet says where. The address is
 * what this sheet is about, so it stands whole in both views, with the chain's own page for it.
 */
function Other({ address, name, nameFrom, role }: { address: Address; name?: string | undefined; nameFrom?: NameSource | undefined; role?: "raiser" | "onRoute" | undefined }) {
  return (
    <>
      <Head address={address} title={name ?? t("common.person.other")} sub={role ? <span className="ah-label">{t(`common.person.role.${role}`)}</span> : undefined} />
      <Section heading="h3" className="gap-1.5" label={t("common.person.address")}>
        <div data-testid={TID.shell.personAddress}>
          <CopyRow value={address} />
        </div>
        <OnExplorer address={address} />
        <p className="ah-label m-0">{t("common.person.onlyAddress")}</p>
        {name && nameFrom ? (
          <p className="ah-label m-0" data-testid={TID.shell.personNameFrom} data-value={nameFrom}>
            {nameFrom === "address" ? t("common.person.nameAddress") : t("common.person.nameFrom", { source: NAME_SOURCE[nameFrom] })}
            {config.names && nameFrom !== "address" ? <Proof> {t("common.person.nameIndex", { index: new URL(config.names.resolver).host })}</Proof> : null}
          </p>
        ) : null}
      </Section>
      <Signals address={address} facts />
    </>
  );
}

/**
 * What Signals holds of a person (signals.tsx), read on every block while the sheet is open: in the
 * viewer's own sheet and in anyone's. A build that names no Signals draws nothing here.
 */
function Signals({ address, facts }: { address: Address; facts: boolean }) {
  const lens = useLens();
  const signals = config.signals?.address;
  const core = CANONICAL_CORE;
  const read = useBlockRead(signals && core ? `signals:${config.chain.id}:${signals}:${address}` : undefined, () => readSignals(clientOf(config.chain.id), signals!, core!, address, BigInt(config.deployment?.deployBlock ?? 0), facts));
  if (!signals || !signalsShown(read.data, lens)) return null;
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.signals")}>
      <SignalRows read={read.data} lens={lens} />
    </Section>
  );
}

/**
 * The way in asked for from the viewer's sheet, drawn by the shell over the page itself: Privy's
 * window in a build that logs in through Privy, the app's own sheet otherwise. Once
 * someone is in, the viewer's sheet opens again, now with the account.
 */
export function PersonEnter() {
  const connected = useRef(false);
  return (
    <ConnectSheet
      onConnected={() => {
        connected.current = true;
      }}
      onClose={() => doneEntering(connected.current)}
    />
  );
}
