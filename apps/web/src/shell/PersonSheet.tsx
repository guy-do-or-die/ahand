import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { erc20Abi, isAddressEqual, type Address, type Hex } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, usePending } from "../chain";
import { config, TESTNET } from "../config";
import { counting } from "../count";
import { t, useLang } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { NAME_SOURCE, farcasterNameFits, forgetOwnName, keepOwnName, setNamesAsked, useIndexQuiet, useNames, useNamesAsked, useOwnNameKept, type AccountName, type NameSource } from "../names";
import { openProfile, useClientUser, useInMiniApp } from "../miniapp";
import { whoByClient } from "../wallet/who";
import { originHere } from "../here";
import { navigate, pressHere, usePlace } from "../router";
import { resolve, type Resolved } from "../routes";
import { useMyAnswers } from "../screens/give/deliver";
import { ChangeKeys } from "../screens/my/ChangeKeys";
import { useListVersion, useRaised, useShaken } from "../screens/my/hooks";
import { all, forHand, handKey } from "../store/db";
import { setSync, useCopyState, useRaisedCopies, useSyncOn } from "../store/copies";
import { TID } from "../testids";
import { CopyRow, LogIn, OPENED, Proof, Qr, Row, Sheet, ThemeToggle, money, shortAddress, Dots, useOpenOne } from "../ui";
import { forgetKeptUnlocks, setAskUnlock, useAskUnlock } from "../store/keys";
import { GlyphSwitch } from "./GlyphSwitch";
import { PersonDisc } from "../ui/PersonDisc";
import { addPasskey, ConnectSheet, disconnectWallet, useWallet, useWalletWords } from "../wallet";
import { askToEnter, doneEntering } from "./person";
import { addPasskeyAside, clearPasskeyNote, PasskeyRow, usePasskeyNote } from "./passkey";
import { OnExplorer } from "./OnExplorer";
import { clearCardLine, MoneyWays } from "./PersonMoney";
import { useLens } from "./lens";
import { LangSwitch } from "./LangSwitch";
import { Notifications } from "./TellMe";
import { LensToggle } from "./LensToggle";
import { hidePerson, type PersonRole, type PersonShown } from "./person";
import { isDowned, readFacts, readSignals, readThanks, readWaiting, SignalsRow, type HandFacts, type Waiting, type WaitingKind, type WaitingWays } from "./signals";
import { keptListOf } from "../screens/thank/thanked";
import { Section } from "../ui/Sectioned";
import { keysPlace, useComing } from "../screens/my/parts";
import { useGivenRead } from "../store/helped";
import { unlockedFor, useSessionVersion } from "../store/keys";

/**
 * The sheet of a person: the viewer's own, opened from the header at any time, or anyone else's,
 * opened from their name. One frame for both, so what the site can say about a person stands in
 * one place whoever it is. It starts with who they are, in one block for both: their mark, their
 * name with the address under it, and their Signals in one row (signals.tsx). For the viewer the
 * money at that address stands between the two, in one line with the two ways it comes and goes,
 * and under the block what waits for them in the contract, the hands this device raised and
 * passed on, this device's settings, and the way out of the account; for an account whose wallet
 * Privy keeps, also a way to add a passkey (passkey.tsx).
 *
 * It is a layer over the page (ui/Sheet), never a place: opening and closing it moves nothing, so
 * the link this tab holds and a half-written form stay where they were. A row that leads to a
 * screen (the list of hands, what waits) closes the sheet and goes there.
 *
 * A part that has nothing behind it is not drawn: Signals in a build that names no Signals
 * contract, notifications until they exist.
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
function RowLink({ to, label, value, testId }: { to: string; label: string; value?: ReactNode; testId?: string }) {
  return (
    <Row
      href={to}
      label={label}
      {...(value !== undefined ? { value } : {})}
      {...(testId ? { testId } : {})}
      onPress={(event) => {
        // A press for a new tab is the browser's: this sheet stays.
        if (!pressHere(event)) return;
        event.preventDefault();
        go(to);
      }}
    />
  );
}

/** The account's own page, /p/<address>: the address alone in the path, never a name. */
function pageOf(address: Address): string {
  return `/p/${address}`;
}

/**
 * Who the sheet is about: the mark, the name, and under the name the address it stands for, short
 * in the calm view and whole under the lens, copied by a press. `sub` is one more quiet line.
 * With `page` the name is a link to the account's own page (the sheet closes first, as a row that
 * leads to a screen does), marked as any name that opens is, with no arrow after it; on that page
 * itself it is plain words. `onName` instead presses it for something else, which `onNameSays`
 * names: a Farcaster profile in a client. With `link` a glyph beside the name copies the link to
 * the account's page (ui/CopyRow `glyph="link"`). Beside the address's copy mark a code mark opens
 * the address's QR under the head, for a phone held up to this one to send to: the one drawing of
 * the address's code, in the viewer's sheet and in anyone's. It stands on the address's line, not
 * the name's, so a long name keeps the whole width. The head is drawn the same in a sheet and on
 * the page: the name's line, then the address's.
 */
function Head({ address, title, sub, page, link, onName, onNameSays }: { address?: Address | undefined; title: string; sub?: ReactNode; page?: string | undefined; link?: string | undefined; onName?: () => void; onNameSays?: { label: string; testId: string } }) {
  const lens = useLens();
  // The code opens under the head on a press, drawn in and brought into view (ui/open-one.ts).
  const code = useOpenOne("person-qr", { local: true });
  return (
    <>
    <div className="ah-person__head">
      <PersonDisc address={address} size={48} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="ah-person__line">
          <h2 className="ah-person__name">
            {onName && onNameSays ? (
              <button type="button" className="ah-person-link" title={onNameSays.label} data-testid={onNameSays.testId} onClick={onName}>
                {title}
                <span className="sr-only">, {onNameSays.label}</span>
              </button>
            ) : page ? (
              <a
                href={page}
                className="ah-person-link"
                data-testid={TID.shell.personName}
                onClick={(event) => {
                  if (!pressHere(event)) return;
                  event.preventDefault();
                  go(page);
                }}
              >
                {title}
              </a>
            ) : (
              title
            )}
          </h2>
          {link ? (
            <>
              {/* A word joiner: the glyph never goes to a line of its own, away from the name's last word. */}
              {"\u2060"}
              <div className="ah-person__link" data-testid={TID.shell.personLink} data-value={link}>
                <CopyRow value={link} compact glyph="link" label={t("common.person.copyLink")} />
              </div>
            </>
          ) : null}
        </div>
        {address ? (
          <div className="ah-person__at">
            <div className="min-w-0" data-testid={TID.shell.personAddress} data-value={address}>
              <CopyRow value={address} compact {...(lens ? {} : { display: shortAddress(address) })} />
            </div>
            <button ref={code.headRef} type="button" className="ah-person__qr" aria-label={t("common.word.showQr")} aria-expanded={code.open} aria-controls={code.open ? code.id : undefined} data-testid={TID.shell.personQr} onClick={code.toggle}>
              <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
                <path d="M2 2h7v7H2zM13 2h7v7h-7zM2 13h7v7H2z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <path d="M4.5 4.5h2v2h-2zM15.5 4.5h2v2h-2zM4.5 15.5h2v2h-2zM13 13h2.5v2.5H13zM17.5 13H20v2.5h-2.5zM15.25 15.25h2.5v2.5h-2.5zM13 17.5h2.5V20H13zM17.5 17.5H20V20h-2.5z" fill="currentColor" />
              </svg>
            </button>
          </div>
        ) : null}
        {sub}
      </div>
    </div>
    {address && code.open ? <Qr id={code.id} value={address} label={t("common.person.address")} className="self-start" /> : null}
    </>
  );
}

/**
 * The viewer's own name. Inside a Farcaster client, logged in with the client's own account, it is
 * the name the client calls that account by (`context.user.username`, as "@name"): the client knows
 * it without asking anyone. Elsewhere it is the name the account's own page read from the index the
 * last time the person opened it, kept on this device (names.ts `keepOwnName`), and until then
 * the one worked out from the address (names.ts, default-name.ts), the name a Hand's card gives an
 * account no index knows. The sheet asks no index for it: opening one's own sheet would tell the
 * index this reader's network address and account together, on any screen, a hidden Hand's too.
 * `asked` says the name came from the index once. A name the account has elsewhere also stands where
 * the viewer chose to pass a Hand on under it (/shake).
 */
function useOwnName(address: Address | undefined): (AccountName & { asked?: true }) | undefined {
  const own = useMemo(() => (address ? [address] : []), [address]);
  const worked = useNames(own, false).get(address?.toLowerCase() ?? "");
  const kept = useOwnNameKept(address);
  const user = useClientUser();
  // Worked out as the sheet is drawn, never swapped in a moment later: a name is never changed under the reader's eyes.
  const name = user?.username;
  const said = name && address && whoByClient() && farcasterNameFits(name) ? `@${name}` : undefined;
  return said ? { name: said, source: "farcaster" } : kept ? { ...kept, asked: true } : worked;
}

/** Where a name is from, in one quiet line; `asked` false for a name no index was asked for (the client's own word). */
function NameFrom({ from, asked = true }: { from: NameSource; asked?: boolean }) {
  return (
    <p className="ah-label m-0" data-testid={TID.shell.personNameFrom} data-value={from}>
      {from === "address" ? t("common.person.nameAddress") : from === "list" ? t("common.person.nameList") : t("common.person.nameFrom", { source: NAME_SOURCE[from] })}
      {config.names && asked && from !== "address" && from !== "list" ? <Proof> {t("common.person.nameIndex", { index: new URL(config.names.resolver).host })}</Proof> : null}
    </p>
  );
}

// ── The viewer ───────────────────────────────────────────────────────────

function Me({ address }: { address: Address | undefined }) {
  const wallet = useWallet();
  const words = useWalletWords();
  const note = usePasskeyNote();
  const lens = useLens();
  const named = useOwnName(address);
  return (
    <>
      <div className="ah-person__who">
        <Head
          address={address}
          // The account's name in place of a bare "You". With nobody in there is no one to name.
          title={address ? (named?.name ?? "…") : t("common.person.me")}
          // Being in needs no words: the money and the way out below say it.
          {...(address ? {} : { sub: <span className="ah-label">{t("common.person.loggedOut")}</span> })}
          // The name leads to the account's own page, what anyone else is shown of it. That page reads
          // the name the way anyone else's screen does, so it is the one they see, except on a device
          // that turned names off: there it is the worked-out one.
          {...(address ? { page: pageOf(address), link: `${originHere()}${pageOf(address)}` } : {})}
        />
        {address ? null : (
          // The way in opens over the page, not over this sheet (shell/person.ts `askToEnter`).
          <LogIn testId={TID.shell.personLogIn} onPress={askToEnter} className="self-start" />
        )}
        {address ? <Money address={address} /> : null}
        {address ? <Signals key={address} address={address} facts={false} own /> : null}
        {/* Where the viewer's own name is from is a detail: they did not pick whom to trust by it. */}
        {/* The own sheet asks no index: a name here is the client's own word, or the one the own page read. */}
        {lens && named ? <NameFrom from={named.source} asked={named.asked === true} /> : null}
      </div>

      {/* Only an account whose wallet Privy keeps has a count (wallet/state.ts `passkeys`). */}
      {address && wallet.passkeys !== undefined ? <PasskeyRow passkeys={wallet.passkeys} note={note} onAdd={() => void addPasskeyAside(addPasskey)} /> : null}

      <Hands address={address} />
      <Settings
        address={address}
        logOut={
          address
            ? {
                label: words.logOut,
                onPress: () => {
                  // Nothing of the account's unlocks stays on the device after a log out (store/keys.ts "kept unlocks").
                  void forgetKeptUnlocks(address);
                  forgetOwnName();
                  void disconnectWallet();
                  close();
                },
              }
            : undefined
        }
      />
    </>
  );
}

/** The token every screen of this build counts in (the raise screen picks it the same way). */
const TOKEN = config.tokens.find((token) => token.kind === "usdc") ?? config.tokens.find((token) => token.kind === "usd") ?? config.tokens[0];

/**
 * The money at the viewer's address, read from the token itself on every block, in one line with
 * the two ways money comes and goes (shell/PersonMoney.tsx); under it what the contract holds for
 * them (`pending`: a thank-you that could not be delivered at once), which leads to the screen
 * that takes it. The address money from elsewhere is sent to is the one under the name. Nothing
 * is claimed while the network can't be read.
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
    <section className="flex flex-col gap-1.5" aria-labelledby="person-money">
      <h3 id="person-money" className="sr-only">
        {t("common.person.money")}
      </h3>
      <MoneyWays
        address={address}
        token={TOKEN}
        held={held.data?.amount}
        sum={
          <p className="ah-person__sum" data-testid={TID.shell.personBalance} data-value={held.data?.amount.toString() ?? ""}>
            {held.data ? money(held.data.amount, held.data.decimals, lang) : held.error ? "—" : "…"}
          </p>
        }
        under={
          <>
            {/* Which dollars and where is the lens's: the sum is in dollars, and each way of moving money
                names the network where it matters. That a build runs on a test network is the page's own
                band, said once for every screen. */}
            {held.error && !held.data ? (
              <p className="ah-label m-0">{t("common.person.money.unread")}</p>
            ) : TESTNET || !lens ? null : (
              <p className="ah-label m-0" data-testid={TID.shell.personMoneyWhere}>
                {t("common.person.money.real", { network: chainName(config.chain), symbol: TOKEN.symbol })}
              </p>
            )}
            {lens ? <p className="ah-meta ah-meta--exact m-0 break-all">{`${TOKEN.symbol} ${TOKEN.address}.balanceOf(${address})${held.data ? ` = ${held.data.amount.toString()}` : ""}`}</p> : null}
            {waiting.data !== undefined && waiting.data > 0n && decimals !== undefined ? (
              <RowLink to="/waiting" label={t("common.word.waitingForYou")} value={money(waiting.data, decimals, lang, { cents: true })} testId={TID.shell.personWaiting} />
            ) : null}
          </>
        }
      />
    </section>
  );
}

/**
 * The viewer's hands. The raised ones are counted as their list shows them (screens/my/hooks.ts
 * `useRaised`): the account's own when one is in, wherever it raised them, and all of the device's
 * when nobody is; no count stands until Core has answered or failed to. Of what was passed on and
 * answered, the account's other devices may hold more: while that is being read the three dots
 * stand in a zero's place, and where nobody has read it yet no zero is claimed.
 */
function Hands({ address }: { address: Address | undefined }) {
  const raised = useRaised(address);
  const shaken = useShaken();
  const sent = useMyAnswers();
  const coming = useComing(address, useGivenRead());
  const count = (n: number | undefined) => (n === undefined || (n === 0 && coming !== undefined && coming !== "copies") ? undefined : n === 0 && coming ? <Dots /> : String(n));
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.hands")}>
      <RowLink to="/my/raised" label={t("common.person.hands.raised")} value={raised.loaded && (!address || raised.whole !== undefined) ? String(raised.mine.length) : undefined} testId={TID.shell.personHands} />
      {/* All three lists stand here whatever they hold, a zero too: the group is the same for everyone and does not grow by a row after a person's first answer. */}
      <RowLink to="/my/shaken" label={t("common.person.hands.shaken")} value={count(shaken.status === "ok" ? shaken.value.length : undefined)} testId={TID.shell.personShaken} />
      <RowLink to="/my/given" label={t("common.person.hands.given")} value={count(sent.loaded ? sent.entries.length : undefined)} testId={TID.shell.personGiven} />
      <RowLink to="/raise" label={t("common.word.raise")} testId={TID.shell.personRaise} />
    </Section>
  );
}

/**
 * Whether this device gives the account's other devices what it keeps, and takes what they keep
 * (store/copies.ts). It stands only with an account in: without one there is nothing to sync by
 * itself. The one line under it says what is so now: that it works, that it waits for the account's
 * confirmation, or that this account gives no keys and nothing of it can be synced.
 */
function Sync({ address }: { address: Address }) {
  useSessionVersion();
  const on = useSyncOn();
  const lens = useLens();
  const copy = useCopyState();
  const place = keysPlace();
  const session = place && unlockedFor(place.chainId, place.core, address);
  if (on === undefined) return null;
  return (
    <div>
      <div className="ah-person__row">
        <span id="person-sync">{t("common.person.settings.sync")}</span>
        <GlyphSwitch on={on} labelledBy="person-sync" describedBy="person-sync-why" testId={TID.shell.personSync} onToggle={() => void setSync(!on)}>
          <SyncGlyph on={on} />
        </GlyphSwitch>
      </div>
      {copy === "jammed" && on ? null : (
        <p id="person-sync-why" className="ah-label ah-label--dim m-0">
          {t(!on ? "common.person.settings.sync.offWhy" : copy === "open" ? "common.person.settings.sync.onWhy" : session && !session.master ? "common.person.settings.sync.noKeys" : "common.person.settings.sync.waits")}
          {lens && (!on || copy === "open") ? ` ${t(on ? "common.person.settings.sync.onLens" : "common.person.settings.sync.offLens")}` : null}
        </p>
      )}
      {(copy === "open" || copy === "jammed") && session?.turn !== undefined ? <ChangeKeys key={copy} jammed={copy === "jammed"} /> : null}
    </div>
  );
}

/** Sync's own mark, in the hand of the lens and theme glyphs: two devices, the second filled when sync is on, so on and off differ by shape. */
function SyncGlyph({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 14.5H3.2A1.7 1.7 0 0 1 1.5 12.8V5.2A1.7 1.7 0 0 1 3.2 3.5H13.8A1.7 1.7 0 0 1 15.5 5.2V6" />
      <rect x="12" y="8" width="6.5" height="10" rx="1.6" fill={on ? "currentColor" : "none"} />
    </svg>
  );
}

/**
 * This device's settings: the same three the page's edges carry, here with their names, and in a
 * build that counts (count.ts) one line on what leaves this device for it (what the settings are
 * and why stands at the page's foot). All three are the footer's own controls (one control for one
 * thing, wherever it is), so a person who knows them there knows them here. Then whether this
 * browser tells the person by Web Push (shell/TellMe.tsx `Notifications`), where it can, with an
 * account in or not, and in a build with an index of names whether this device asks it (`Names`).
 * With an account in, two more which no edge carries: `Sync`, and whether links and replies stay
 * unlocked on this device (`Unlocks`).
 *
 * The group is named by a quiet label, "This device", drawn as the hands' one is (a `Section` with
 * `heading="h3"`), so the rows under it read as another group and not as more hands. Under it they
 * stand shut under one row, "Settings", the row that opens something under itself (ui/Rows.tsx
 * `expanded`, its ⌄, as the fund's row after a thank): a press opens them in place, draws them in
 * and brings them into view (ui/open-one.ts), and a second shuts them. They open only on that
 * press, never by themselves, and each opening of the sheet finds them shut. With an account in,
 * "Log out" is the group's last row, after them while they stand open: something this device does
 * at once (it forgets the account), so a row that acts, with no mark (ui/Rows.tsx `acts`). The
 * opened settings end by room (ui/Rows.tsx `OPENED`), so "Log out" reads as after them and not as
 * one more setting. At the right of "Details", before its switch, quiet words name the `?` key that flips the lens,
 * only where there is a keyboard and a fine pointer (design/talk.css `.ah-key`): a screen reader has
 * it from the switch itself (`aria-keyshortcuts`, shell/LensToggle.tsx).
 */
function Settings({ address, logOut }: { address: Address | undefined; logOut: { label: string; onPress: () => void } | undefined }) {
  const { id, open, toggle, headRef, body } = useOpenOne("settings", { local: true });
  return (
    <Section heading="h3" className="gap-1.5" label={t("common.person.device")}>
      <Row ref={headRef} label={t("common.person.settings")} expanded={open} {...(open ? { controls: id } : {})} onPress={toggle} testId={TID.shell.personSettings} />
      {open ? (
        <div {...body} className={`${OPENED} flex flex-col gap-1.5`}>
          <div className="ah-person__row">
            <span>{t("common.language")}</span>
            <LangSwitch testId={TID.shell.personLang} className="ah-person__lang" />
          </div>
          <div className="ah-person__row">
            <span>{t("common.person.settings.theme")}</span>
            <ThemeToggle className="ah-person__glyph" />
          </div>
          <div className="ah-person__row">
            <span>{t("common.person.settings.lens")}</span>
            <span className="inline-flex items-center">
              <span className="ah-label ah-label--dim ah-key" aria-hidden="true" data-testid={TID.shell.personLensKey}>
                {t("common.person.settings.lens.key")}
              </span>
              <LensToggle testId={TID.shell.personLens} className="ah-person__glyph" />
            </span>
          </div>
          <Notifications />
          {config.names ? <Names /> : null}
          {address ? <Unlocks /> : null}
          {/* Last: the only row with words and an action of its own under it. */}
          {address && config.relays.length > 0 ? <Sync address={address} /> : null}
          {counting() ? (
            <p className="ah-label m-0" data-testid={TID.shell.personCounts}>
              {t("common.person.counts")}
            </p>
          ) : null}
        </div>
      ) : null}
      {logOut ? <Row acts label={logOut.label} onPress={logOut.onPress} testId={TID.shell.personLogOut} /> : null}
    </Section>
  );
}

/**
 * Whether this device keeps links and replies unlocked between visits (the default) or asks for the
 * confirmation on every visit (store/keys.ts "kept unlocks"): a row like the others, its switch a
 * padlock, open while they are kept. Asking on every visit takes out every unlock this device kept.
 */
function Unlocks() {
  const ask = useAskUnlock();
  return (
    <div className="ah-person__row" data-testid={TID.shell.personUnlocks} data-value={ask ? "ask" : "keep"}>
      <span id="person-unlocks">{t("common.person.settings.unlocks")}</span>
      <GlyphSwitch on={!ask} labelledBy="person-unlocks" testId={TID.shell.personUnlocksChoice} onToggle={() => void setAskUnlock(!ask)}>
        <LockGlyph open={!ask} />
      </GlyphSwitch>
    </div>
  );
}

/**
 * Whether this device asks the index for the names accounts have elsewhere (names.ts
 * `setNamesAsked`): on by default. Off, every account goes by the name worked out from its address,
 * as when the index fails, and the viewer's own name kept here is forgotten.
 */
function Names() {
  const on = useNamesAsked();
  return (
    <div className="ah-person__row" data-testid={TID.shell.personNames} data-value={on ? "on" : "off"}>
      <span id="person-names">{t("common.person.settings.names")}</span>
      <GlyphSwitch on={on} labelledBy="person-names" testId={TID.shell.personNamesChoice} onToggle={() => setNamesAsked(!on)}>
        <BadgeGlyph on={on} />
      </GlyphSwitch>
    </div>
  );
}

/** A name badge, the head and the name beside it as the sheet's own head stands: filled while names are asked. */
function BadgeGlyph({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {on ? (
        <path d="M3.8 4.5H16.2A1.8 1.8 0 0 1 18 6.3V13.7A1.8 1.8 0 0 1 16.2 15.5H3.8A1.8 1.8 0 0 1 2 13.7V6.3A1.8 1.8 0 0 1 3.8 4.5ZM9.65 10a2.75 2.75 0 1 1-5.5 0a2.75 2.75 0 1 1 5.5 0ZM11.95 6.9H14.05A1.5 1.5 0 0 1 14.05 9.9H11.95A1.5 1.5 0 0 1 11.95 6.9ZM11.95 10.1H12.65A1.5 1.5 0 0 1 12.65 13.1H11.95A1.5 1.5 0 0 1 11.95 10.1Z" fillRule="evenodd" fill="currentColor" />
      ) : (
        <>
          <path d="M3.8 4.5H16.2A1.8 1.8 0 0 1 18 6.3V13.7A1.8 1.8 0 0 1 16.2 15.5H3.8A1.8 1.8 0 0 1 2 13.7V6.3A1.8 1.8 0 0 1 3.8 4.5Z" />
          <circle cx="6.9" cy="10" r="2" />
          <path d="M11.2 8.4h3.6M11.2 11.6h2.2" />
        </>
      )}
    </svg>
  );
}

/** A padlock: open while links and replies are kept unlocked, shut while each visit asks. */
function LockGlyph({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="9" width="13" height="9" rx="1.8" fill={open ? "none" : "currentColor"} />
      <path d={open ? "M6.5 9V6a3.5 3.5 0 0 1 6.8-1.2" : "M6.5 9V6a3.5 3.5 0 0 1 7 0v3"} />
    </svg>
  );
}

// ── Someone else ─────────────────────────────────────────────────────────

/**
 * Anyone but the viewer: the same first block as the viewer's, without the money. The name opens
 * the account's own page (/p/<address>, screens/person), the same block as a place, and the glyph
 * beside it copies that page's link. The rest is evidence and stands under the lens: that the site
 * knows an account by its address and by nothing else, where its name is from (an index, or the
 * address it was worked out from), and the chain's own page for it.
 */
export function Other({ address, name: given, nameFrom: givenFrom, role, page = false, keep = false }: { address: Address; name?: string | undefined; nameFrom?: NameSource | undefined; role?: PersonRole | undefined; /** Drawn as the account's own page: no screen gave a name, so the index is asked for this one account, and the name opens nothing, for this is its page. */ page?: boolean; /** The viewer's own account on its page: what the index says of it is kept (names.ts `keepOwnName`), so their own sheet stands under it. */ keep?: boolean }) {
  // On the account's own page the index is asked for it: whoever sent the link showed the account by
  // it. For the viewer's own account that is what others are shown of it, read from the index (names.ts)
  // once the person opened their page. One's own sheet asks none by itself, and the client's own
  // word for the account is not what anyone else is shown.
  const asks = page && given === undefined;
  const asked = useMemo(() => (asks ? [address] : []), [asks, address]);
  // Over a hidden Hand's screen nothing is asked: the name is then the worked-out one, as readers there see it.
  const quiet = useIndexQuiet();
  const indexed = useNames(asked, asks && !quiet).get(address.toLowerCase());
  const inClient = useInMiniApp();
  // What the index said of the viewer's own account is kept, so their own sheet stands under it without asking.
  const said = keep && asks && !quiet && indexed ? `${indexed.source}:${indexed.name}` : undefined;
  useEffect(() => {
    if (said) keepOwnName(address, inClient);
  }, [said, address, inClient]);
  const name = asks ? indexed?.name : given;
  const nameFrom = asks ? indexed?.source : givenFrom;
  const lens = useLens();
  // Over a hidden Hand's screen not either: the number comes from the index.
  const fid = useFarcasterNumber(address, !quiet && name !== undefined && nameFrom === "farcaster");
  // Not over a hidden Hand's screen: the page would ask the index for this account, which the screen never does.
  const toPage = !quiet;
  return (
    <>
      <div className="ah-person__who">
        <Head
          address={address}
          title={name ?? (asks ? "…" : t("common.person.other"))}
          {...(role ? { sub: <span className="ah-label">{t(`common.person.role.${role}`)}</span> } : {})}
          {...(toPage ? { link: `${originHere()}${pageOf(address)}` } : {})}
          // Inside a client a Farcaster name opens that account's profile there; elsewhere the name opens the account's page.
          {...(fid ? { onName: () => void openProfile(fid), onNameSays: { label: t("common.person.farcasterProfile"), testId: TID.shell.personProfile } } : toPage && !page ? { page: pageOf(address) } : {})}
        />
        <Signals key={address} address={address} facts />
      </div>
      {/* Where a name is from is evidence, the lens's, as in the viewer's own sheet. */}
      {lens ? (
        <div className="flex flex-col gap-1.5" data-testid={TID.shell.personEvidence}>
          <p className="ah-label m-0">{t("common.person.onlyAddress")}</p>
          {name && nameFrom ? <NameFrom from={nameFrom} /> : null}
          <OnExplorer address={address} />
        </div>
      ) : null}
    </>
  );
}

/**
 * The Farcaster number of an account shown under a name from Farcaster, inside a client only. It comes
 * with the name in the index's answer, which was already asked for it (names.ts keeps it, so nothing
 * new is asked).
 */
function useFarcasterNumber(address: Address, fromFarcaster: boolean): number | undefined {
  const inClient = useInMiniApp();
  const ask = inClient && fromFarcaster;
  const accounts = useMemo(() => (ask ? [address] : []), [ask, address]);
  const indexed = useNames(accounts, ask).get(address.toLowerCase());
  return ask && indexed?.source === "farcaster" ? indexed.fid : undefined;
}

/**
 * For each account in on this page, what the looks for what waits keep between them (signals.tsx
 * `WaitingWays`): the Hands of which nothing can ever wait for it here (those thanked along a route
 * that does not name it, those whose 🤝 it took, those that went back, and those it raised whose
 * list names an author), how often a Hand's route could not be read, and the 🤝 calls made.
 * Finding that out takes a dozen requests a Hand and never changes, so it is asked once a visit.
 */
type Known = Required<Pick<WaitingWays, "never" | "failed" | "calls" | "own" | "listless">>;
const KNOWN = new Map<Address, Known>();
/**
 * The screens over which the own sheet reads the account's shelf of raises: the raiser's own (/raise,
 * /thank, the raised list and a raised Hand's page) and those of neither side. A list, not the
 * screens left out, so a screen added later reads nothing until it is put here. Left out is the
 * helper's side and where it leads: a Hand opened from its link, /give, /shake, /waiting, the given
 * and shaken lists, an answer's page, a Down, a tip, the open Hands a helper looks through (/hands)
 * and a person's page, which the sheet over a Hand just answered opens; over those a read of the
 * raiser's shelf would tell a relay whose answer or pass was just sent.
 */
const RAISERS = new Set(["landing", "raise", "thank", "paper", "core", "check"]);
export function raisersSide({ name, params }: Resolved): boolean {
  // /my/raised and a raised Hand's page under it; not /my/shaken, /my/given or an answer's page.
  if (name === "my") return params.list === "raised" || (params.list === undefined && params.given === undefined);
  return RAISERS.has(name);
}
function knownOf(account: Address): Known {
  const known = KNOWN.get(account) ?? { never: new Set<bigint>(), failed: new Map<bigint, number>(), calls: new Map(), own: [], listless: new Set<bigint>() };
  KNOWN.set(account, known);
  return known;
}

/** How long the store must stand still before a record that came in starts another look: records come in bursts. */
const RECORDS_SETTLE_MS = 1_000;

/**
 * What a 🙏's list is taken from here, as one word: the account's records of its raises on this
 * chain's Core (one comes, goes or opens), the answers kept for the Hands whose 🙏 waited on a list
 * at the last look (`listless`), and the session's turn, as an unlock opens a record with no secrets
 * of its own. Read at once, then again a moment after the store or the session last changed. Only
 * the 🙏 step is looked for again on this (`readThanks`), not on every change of the store.
 */
function useThankSources(account: Address, on: boolean): string | undefined {
  const version = useListVersion();
  const session = useSessionVersion();
  const [sources, setSources] = useState<string>();
  const first = useRef(true);
  useEffect(() => {
    const core = CANONICAL_CORE;
    if (!on || !core) return;
    let live = true;
    const wait = first.current ? 0 : RECORDS_SETTLE_MS;
    first.current = false;
    const timer = setTimeout(() => {
      const listless = [...knownOf(account).listless];
      Promise.all([all("hands"), Promise.all(listless.map((handId) => forHand("inbox", handKey(config.chain.id, core, handId)).catch(() => [])))]).then(
        ([kept, answers]) => {
          if (!live) return;
          const records = kept
            .filter((record) => record.chainId === config.chain.id && isAddressEqual(record.core as Address, core) && isAddressEqual(record.raiser as Address, account) && record.handId !== undefined)
            .map((record) => `${record.handId}${record.sealed ? ":sealed" : ""}`)
            .sort()
            .join(",");
          setSources(`${records}|${answers.flat().map((answer) => answer.id).sort().join(",")}|${session}`);
        },
        () => live && setSources((was) => was ?? ""),
      );
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [on, account, version, session]);
  return sources;
}

/** A value as it stands: the first one at once, every later one only once it stood still for `ms`. */
function useSettled<T>(value: T | undefined, ms: number): T | undefined {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    if (settled === undefined) return setSettled(value);
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, settled, ms]);
  return settled;
}

/**
 * What Signals holds of a person (signals.tsx): in the viewer's own sheet and in anyone's. The
 * counts are read on every block while the sheet is open. The two slower looks are made apart from
 * them, so a node that refuses one takes nothing from the counts: the facts of someone else's
 * hands once there is a 👎 to read them against, and in the viewer's own sheet what waits to be
 * recorded, once when the sheet opens and again after something was recorded. A build that names
 * no Signals draws nothing here.
 */
function Signals({ address, facts, own = false }: { address: Address; facts: boolean; /** The viewer's own sheet, with their account in: what waits for them is read and can be recorded. */ own?: boolean }) {
  const lens = useLens();
  // Its own id: the viewer's sheet may stand over a person's page, each with Signals of its own.
  const heading = useId();
  const signals = config.signals?.address;
  const core = CANONICAL_CORE;
  const read = useBlockRead(signals && core ? `signals:${config.chain.id}:${signals}:${address}` : undefined, () => readSignals(clientOf(config.chain.id), signals!, address));
  const place = useMemo(() => (signals && core ? { signals, core, forwarder: config.forwarder } : undefined), [signals, core]);

  const judged = facts && isDowned(read.data);
  const [known, setKnown] = useState<HandFacts>();
  useEffect(() => {
    if (!judged || !place) return;
    let live = true;
    readFacts(clientOf(config.chain.id), place, address).then(
      (found) => live && setKnown(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [judged, place, address]);

  // The Hands this device passed on with this account as the Shake's payee, its own and those that came
  // from the account's other devices: read first for a 🤝, before the chain's thanked routes are.
  // Only in the viewer's own sheet: anyone else's reads nothing this device keeps.
  const shaken = useShaken(own);
  // The account's records of its raises, which its other devices give this one: a 🙏 takes the
  // Hand's list from them. Read only over a screen of the raiser's side or of neither (`raisersSide`),
  // as each screen of the raiser's starts it (store/copies.ts `useRaisedCopies`): over the screen of
  // an answer just sent, or a pass, a read of the raiser's shelf would tell a relay whose it was.
  const here = raisersSide(resolve(usePlace()));
  useRaisedCopies(own && signals !== undefined && here);
  // What a 🙏's list is taken from, come later: a reason to look for the 🙏 again.
  const sources = useThankSources(address, own && place !== undefined);
  const sourced = sources !== undefined;
  // A pass that came from another device starts a whole look, once the copies stood still a moment.
  const passes = useSettled(shaken.status === "ok" ? shaken.value.filter((record) => record.chainId === config.chain.id && core !== undefined && isAddressEqual(record.core as Address, core) && record.payee !== undefined && isAddressEqual(record.payee as Address, address)).map((record) => record.handId).join(",") : undefined, RECORDS_SETTLE_MS);
  const [waiting, setWaiting] = useState<Waiting>();
  const [look, setLook] = useState(0);
  // Kept while the sheet stands: what went from here, which a node a block behind would offer again.
  const went = useRef({ raise: new Set<bigint>(), shake: new Set<bigint>(), thank: new Set<bigint>() });
  // The sources the 🙏 found now was looked for with, and those as they are now.
  const thanksFor = useRef<string | undefined>(undefined);
  const sourcesNow = useRef(sources);
  sourcesNow.current = sources;
  const [looked, setLooked] = useState(0);
  // A 🙏 of a Hand with data takes its whole list: the account's record of the raise holds it, and so does an answer kept here.
  const listOf = useCallback((handId: bigint, dataHash: Hex, thanked: Hex) => keptListOf(config.chain.id, place!.core, handId, dataHash, thanked), [place]);
  useEffect(() => {
    if (!own || !place || passes === undefined || !sourced) return;
    let live = true;
    const from = sourcesNow.current;
    readWaiting(clientOf(config.chain.id), place, address, passes === "" ? [] : passes.split(",").map(BigInt), { ...knownOf(address), listOf }).then(
      (found) => {
        if (!live) return;
        setWaiting({
          raise: found.raise.filter((handId) => !went.current.raise.has(handId)),
          shake: found.shake.filter(({ handId }) => !went.current.shake.has(handId)),
          thank: found.thank.filter(({ handId }) => !went.current.thank.has(handId)),
        });
        thanksFor.current = from;
        setLooked((n) => n + 1);
      },
      // Not read: the counts stand, and nothing is offered.
      () => live && setWaiting(undefined),
    );
    return () => {
      live = false;
    };
  }, [own, place, address, passes, look, sourced, listOf]);
  // Sources that changed since the 🙏 was looked for: the 🙏 step alone, over the account's thanked Hands the last look found.
  useEffect(() => {
    if (!own || !place || sources === undefined || thanksFor.current === undefined || sources === thanksFor.current) return;
    let live = true;
    const ways = knownOf(address);
    readThanks(clientOf(config.chain.id), place, ways.own, { ...ways, listOf }).then(
      (thank) => {
        if (!live) return;
        thanksFor.current = sources;
        setWaiting((now) => now && { ...now, thank: thank.filter(({ handId }) => !went.current.thank.has(handId)) });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [own, place, address, sources, looked, listOf]);
  const onTaken = useCallback((kind: WaitingKind, hands: bigint[]) => {
    // What went is no longer offered, at once and in the next look, which says what else the chain has.
    for (const handId of hands) went.current[kind].add(handId);
    setWaiting(
      (now) =>
        now && {
          raise: kind === "raise" ? now.raise.filter((handId) => !hands.includes(handId)) : now.raise,
          shake: kind === "shake" ? now.shake.filter(({ handId }) => !hands.includes(handId)) : now.shake,
          thank: kind === "thank" ? now.thank.filter(({ handId }) => !hands.includes(handId)) : now.thank,
        },
    );
    setLook((n) => n + 1);
  }, []);

  if (!signals) return null;
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading} className="sr-only">
        {t("common.person.signals")}
      </h3>
      <SignalsRow read={read.data} lens={lens} facts={judged ? known : undefined} account={address} {...(own ? { mine: { signals, account: address, waiting, onTaken } } : {})} />
    </section>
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
