import { costOf } from "@ahand/sdk";
import { useState, type ReactNode } from "react";

import { config } from "../config";
import {
  AddressInput,
  ChipRow,
  CopyRow,
  CostLine,
  HandCard,
  Disclose,
  Emoji,
  ErrorBand,
  Identity,
  PayeePicker,
  Logo,
  Mark,
  MetaLine,
  MoneyInput,
  Qr,
  QuietButton,
  ReceiptTable,
  RewardBar,
  RouteProofs,
  Sheet,
  SwipeButton,
  ThemeToggle,
  TxRail,
  money,
  shortAddress,
  useLang,
  type AddressReading,
  type Picked,
  type MoneyReading,
} from "../ui";
import {
  ASKER,
  BLOCK,
  DECIMALS,
  EXPIRY,
  HAND_NOUN,
  HAND_WORDS,
  HELPER,
  HOLDER_A,
  HOLDER_B,
  HOSTILE_WORDS,
  LONG_ROUTE,
  PAYEE_CTX,
  REFUNDED_AT,
  REFUND_ROWS,
  SHORT_ROUTE,
  THANKED_AT,
  THANKS_ONLY_ROWS,
  THANK_LANDED,
  THANK_ROWS,
  addressOf,
  dollars,
} from "./fixtures";
import { TwistGallery } from "./twist";
import { LoginWays, type FoundApp, type LoginActions, type LoginOut, type LoginProblem, type LoginStep } from "../wallet/LoginWays";
import { WALLET_WORDS } from "../wallet/words";
import metamaskFox from "./metamask-fox.svg?raw";

/**
 * Every component of the kit with sample data. The names of sections and
 * cases are the workbench's own labels, in English; everything inside a component speaks the
 * panel's language.
 */

/** The sample words that a screen would bring: its own sentences, in the panel's language. */
const SAY = {
  en: {
    raise: "Raise a hand",
    pass: "Pass it on",
    help: "I can help",
    thank: "Say thanks",
    compact: "Make my link",
    off: "Send my answer",
    quiet: "Look for a newer hand by this raiser",
    quietSmall: "Show QR",
    quietText: "Do it without us",
    chips: "The reward",
    yourCall: "your call",
    days: "Open for",
    bar: "At least $28 of the $40 reward",
    meta: "Send it to people who might know someone · or who can help themselves",
    gestures: ["raise a hand", "pass it on", "help", "thank"],
    discloseSentence: "This link pays 0x7099…79C8 2% if its route is thanked.",
    discloseLabel: "how this is known",
    markSource: "read back from the written link",
    moneyLabel: "How much is the reward?",
    moneyHint: "Zero is fine: a hand can ask for a thank-you only.",
    addressLabel: "Where should the money land?",
    errorWhat: "Can't reach the network right now.",
    errorKept: "Nothing was sent.",
    refusedWhat: "This hand is already closed.",
    refusedKept: "Nothing was sent.",
    again: "Try again",
    sheetLabel: "Pass it on",
    sheetOpen: "Open the sheet",
    sheetBody: "Keep a little for yourself, or pass it all on.",
    identityName: "ani.eth",
    connectAsked: "The screen was asked to connect",
  },
  ru: {
    raise: "Поднять руку",
    pass: "Передать дальше",
    help: "Могу помочь",
    thank: "Сказать спасибо",
    compact: "Сделать мою ссылку",
    off: "Отправить ответ",
    quiet: "Поискать новую руку того же человека",
    quietSmall: "Показать QR",
    quietText: "Сделать без нас",
    chips: "Награда",
    yourCall: "сколько решите",
    days: "Открыта",
    bar: "Минимум $28 из награды $40",
    meta: "Отправьте тем, кто может знать нужного человека · или может помочь сам",
    gestures: ["поднять руку", "передать дальше", "помочь", "поблагодарить"],
    discloseSentence: "Эта ссылка платит 0x7099…79C8 2%, если за её путь поблагодарят.",
    discloseLabel: "откуда это известно",
    markSource: "прочитано из записанной ссылки",
    moneyLabel: "Какая награда?",
    moneyHint: "Можно и ноль: рука может просить только спасибо.",
    addressLabel: "Куда придут деньги?",
    errorWhat: "Сеть сейчас недоступна.",
    errorKept: "Ничего не отправлено.",
    refusedWhat: "Эта рука уже закрыта.",
    refusedKept: "Ничего не отправлено.",
    again: "Попробовать ещё раз",
    sheetLabel: "Передать дальше",
    sheetOpen: "Открыть лист",
    sheetBody: "Оставьте себе чуть-чуть — или передайте всё дальше.",
    identityName: "ani.eth",
    connectAsked: "Экран попросили подключить",
  },
} as const;

function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="g-section" data-kit={name}>
      <h2 className="ah-meta ah-meta--ink g-section__name">{name}</h2>
      {children}
    </section>
  );
}

function Case({ name, children, id }: { name: string; children: ReactNode; id?: string }) {
  return (
    <div className="g-case" data-case={id}>
      <span className="ah-meta">{name}</span>
      {children}
    </div>
  );
}

function ChipsCase() {
  const lang = useLang();
  const say = SAY[lang];
  const [amount, setAmount] = useState("40");
  const [days, setDays] = useState("30");
  return (
    <>
      <ChipRow
        label={say.chips}
        selectedKey={amount}
        onSelect={setAmount}
        options={[
          { key: "20", label: money(dollars(20), DECIMALS, lang) },
          { key: "40", label: money(dollars(40), DECIMALS, lang) },
          { key: "100", label: money(dollars(100), DECIMALS, lang) },
          { key: "own", label: say.yourCall, dashed: true },
        ]}
      />
      <ChipRow
        label={say.days}
        desktop
        selectedKey={days}
        onSelect={setDays}
        options={["7", "30", "90", "180"].map((key) => ({ key, label: key }))}
      />
    </>
  );
}

function MoneyCase() {
  const say = SAY[useLang()];
  const [reading, setReading] = useState<MoneyReading>({ status: "ok", amount: dollars(40) });
  return (
    <div className="ah-stack" data-reading={reading.status} data-amount={"amount" in reading ? reading.amount.toString() : undefined}>
      <MoneyInput label={say.moneyLabel} decimals={DECIMALS} initial={dollars(40)} max={dollars(1000)} hint={say.moneyHint} onReading={setReading} />
      <span className="ah-meta" data-testid="money-read">
        {reading.status}
        {"amount" in reading ? ` · ${reading.amount.toString()}` : ""}
      </span>
    </div>
  );
}

function AddressCase() {
  const say = SAY[useLang()];
  const [reading, setReading] = useState<AddressReading>({ status: "empty" });
  return (
    <div className="ah-stack">
      <AddressInput label={say.addressLabel} ctx={PAYEE_CTX} onReading={setReading} />
      <span className="ah-meta" data-testid="address-read">
        payeeProblem · {reading.status}
        {"problem" in reading ? ` · ${reading.problem}` : ""}
      </span>
    </div>
  );
}

function PickedReadout({ picked }: { picked: Picked }) {
  return (
    <span className="ah-meta ah-meta--exact" data-testid="payee-read">
      {picked === undefined
        ? "not chosen yet"
        : picked === "none"
          ? "no one is named"
          : `${picked.choice} · payee ${picked.payee} · confirmed by ${picked.signing.kind}${picked.flagged ? ` · flagged ${picked.flagged}` : ""}`}
    </span>
  );
}

function PayeeCase({ connected, purpose = "give", allowNone = false }: { connected: boolean; purpose?: "give" | "shake"; allowNone?: boolean }) {
  const say = SAY[useLang()];
  const [picked, setPicked] = useState<Picked>();
  const [asked, setAsked] = useState(0);
  return (
    <div className="ah-stack">
      <PayeePicker purpose={purpose} allowNone={allowNone} account={connected ? HOLDER_A : undefined} onConnect={() => setAsked(asked + 1)} ctx={PAYEE_CTX} onChange={setPicked} />
      <PickedReadout picked={picked} />
      {asked > 0 ? (
        <span className="ah-label" data-testid="payee-connect-asked">
          {say.connectAsked} ({asked})
        </span>
      ) : null}
    </div>
  );
}

/** A crypto app as a browser extension announces it: its own name and its own icon, as a `data:` image (EIP-6963). */
const FOUND: FoundApp[] = [{ id: "io.metamask", name: "MetaMask", icon: `data:image/svg+xml,${encodeURIComponent(metamaskFox)}` }];

/** Three wallets with icons of different shapes (a circle, a square to its edges, the fox): their edges are what the row must not fringe. */
const svgIcon = (body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`)}`;
const FOUND_THREE: FoundApp[] = [
  { id: "example.round", name: "Round", icon: svgIcon('<circle cx="16" cy="16" r="16" fill="royalblue"/><circle cx="16" cy="16" r="7" fill="white"/>') },
  { id: "example.square", name: "Square", icon: svgIcon('<rect width="32" height="32" fill="crimson"/><rect x="10" y="8" width="12" height="16" rx="3" fill="white"/>') },
  ...FOUND,
];

/** Presses that wait: the gallery shows a step, it logs nobody in. */
const STILL: LoginActions = {
  sendCode: () => new Promise((resolve) => setTimeout(resolve, 600)),
  submitCode: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("invalid code")), 600)),
  social: () => new Promise(() => undefined),
  passkey: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("NotAllowedError")), 900)),
  newPasskey: () => new Promise(() => undefined),
  farcaster: () => new Promise(() => undefined),
  app: () => new Promise(() => undefined),
};

function LoginCase({ step, problem, google = true, client, waits = false, out, found = FOUND, account = false }: { step?: LoginStep; problem?: LoginProblem; google?: boolean; client?: string; waits?: boolean; out?: LoginOut; found?: FoundApp[]; account?: boolean }) {
  return (
    <div className="g-login">
      <LoginWays actions={STILL} found={found} google={google} network="Base Sepolia" onIn={() => undefined} initialAccount={account} {...(client ? { client, out, ...(waits ? { asked: () => STILL.app() } : { none: true }) } : {})} {...(step ? { initial: step } : {})} {...(problem ? { initialProblem: problem } : {})} />
    </div>
  );
}

function SheetCase() {
  const say = SAY[useLang()];
  const [open, setOpen] = useState(false);
  return (
    <>
      <QuietButton compact onClick={() => setOpen(true)} data-testid="sheet-open" className="self-start">
        {say.sheetOpen}
      </QuietButton>
      {open ? (
        <Sheet label={say.sheetLabel} labelEmoji="🤝" onClose={() => setOpen(false)}>
          <div className="mt-6 flex flex-1 flex-col gap-6">
            <p className="m-0 text-[28px] leading-[1.08] font-extrabold tracking-[-0.025em]">{say.sheetBody}</p>
            <div className="mt-auto">
              <SwipeButton gesture="shake" className="w-full" onClick={() => setOpen(false)}>
                {say.compact}
              </SwipeButton>
            </div>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

export function Kit() {
  const lang = useLang();
  const say = SAY[lang];
  const hand = HAND_WORDS[lang];
  const described = { status: "attached", title: hand.title, content: hand.content } as const;
  const handProps = { decimals: DECIMALS, expiry: EXPIRY, raiser: ASKER, handId: 12n, block: BLOCK, timeZone: "UTC" } as const;
  const gas = 182_000n;

  return (
    <div className="g-sections">
      <Section name="Logo">
        <div className="g-row">
          <Logo size={40} />
          <Logo size={26} />
          <Logo size={11} />
        </div>
      </Section>

      <Section name="HandCard">
        <Case name="open · the viewer holds 70%" id="open">
          <HandCard {...handProps} state="open" description={described} reward={dollars(40)} claimBps={7000} />
        </Case>
        <Case name="open · no reward" id="no-reward">
          <HandCard {...handProps} state="open" description={described} reward={0n} claimBps={7000} />
        </Case>
        <Case name="open · the description did not arrive" id="lost">
          <HandCard {...handProps} state="open" description={{ status: "lost" }} reward={dollars(40)} claimBps={7000} />
        </Case>
        <Case name="expired: time is up, still open on chain" id="expired">
          <HandCard {...handProps} state="expired" description={described} reward={dollars(40)} claimBps={7000} />
        </Case>
        <Case name="thanked, with its receipt" id="thanked">
          <HandCard {...handProps} state="thanked" closedAt={THANKED_AT} description={described} reward={dollars(40)}>
            <ReceiptTable rows={THANK_ROWS} decimals={DECIMALS} />
          </HandCard>
        </Case>
        <Case name="refunded" id="refunded">
          <HandCard {...handProps} state="refunded" closedAt={REFUNDED_AT} description={described} reward={dollars(40)} />
        </Case>
        <Case name="no block yet: dates only, nothing claimed" id="no-clock">
          <HandCard {...handProps} block={undefined} state={undefined} description={described} reward={dollars(40)} claimBps={7000} />
        </Case>
        <Case name="the public view: no place on a route, a proved name, a title that is no question" id="public">
          <HandCard {...handProps} state="open" description={{ status: "attached", title: HAND_NOUN[lang] }} reward={dollars(1234.5)} raiserName={{ name: say.identityName, source: "ens" }} />
        </Case>
        <Case name="a reader in Tbilisi (UTC+4): a date opens in their zone, then in UTC" id="zone">
          <HandCard {...handProps} timeZone="Asia/Tbilisi" state="open" description={described} reward={dollars(40)} claimBps={7000} />
        </Case>
        <Case name="the raiser's own card (/my, /care, /thank): the floor they set, rows about whoever helps" id="raiser">
          <HandCard {...handProps} viewer="raiser" state="open" description={described} reward={dollars(50)} claimBps={7000} />
        </Case>
        <Case name="a preview, before the hand is on the chain: no number, so no source to open" id="preview">
          <HandCard {...handProps} handId={undefined} state="open" description={described} reward={dollars(40)} />
        </Case>
        <Case name="the words promise $5,000; the reward on chain is $1" id="amount-flag">
          <HandCard {...handProps} state="open" description={{ status: "attached", ...HOSTILE_WORDS.claim }} reward={dollars(1)} claimBps={9000} />
        </Case>
        <Case name="hostile words: a direction override, zero-width characters, look-alikes" id="hostile-words">
          <HandCard {...handProps} state="open" description={{ status: "attached", ...HOSTILE_WORDS.tricks }} reward={dollars(1)} claimBps={9000} />
        </Case>
        <Case name="long words: clamped, the terms stay in view" id="long-words">
          <HandCard {...handProps} state="open" description={{ status: "attached", ...HOSTILE_WORDS.long }} reward={dollars(1)} claimBps={9000} />
        </Case>
      </Section>

      <Section name="SwipeButton">
        <SwipeButton gesture="raise">{say.raise}</SwipeButton>
        <SwipeButton gesture="shake">{say.pass}</SwipeButton>
        <SwipeButton gesture="give" variant="amber">
          {say.help}
        </SwipeButton>
        <SwipeButton gesture="thank" variant="amber">
          {say.thank}
        </SwipeButton>
        <div className="g-row">
          <SwipeButton gesture="shake">
            {say.compact}
          </SwipeButton>
          <SwipeButton gesture="give" variant="amber" disabled>
            {say.off}
          </SwipeButton>
        </div>
      </Section>

      <Section name="QuietButton">
        <QuietButton>{say.quiet}</QuietButton>
        <div className="g-row">
          <QuietButton compact>{say.quietSmall}</QuietButton>
          <QuietButton compact disabled>
            {say.quietSmall}
          </QuietButton>
          <QuietButton variant="text">{say.quietText}</QuietButton>
        </div>
      </Section>

      <Section name="ChipRow">
        <ChipsCase />
      </Section>

      <Section name="RewardBar">
        <RewardBar progress={0.7} label={say.bar} />
        <RewardBar progress={0.7} size="sm" label={say.bar} />
        <RewardBar progress={0.7} size="md" label={say.bar} />
        <RewardBar progress={0.7} size="lg" label={say.bar} />
      </Section>

      <Section name="RouteProofs">
        <Case name="three hands, then you">
          <RouteProofs hands={SHORT_ROUTE} you />
        </Case>
        <Case name="ten hands, one under another">
          <RouteProofs hands={LONG_ROUTE} you />
        </Case>
        <Case name="a finished route: no viewer, the giver last">
          <RouteProofs hands={[...SHORT_ROUTE, { role: "giver", address: HELPER }]} />
        </Case>
        <Case name="a pass that named the raiser's own address is flagged on the hand" id="route-raiser">
          <RouteProofs hands={[{ role: "raiser", address: ASKER }, { role: "shaker", address: ASKER, flag: "raiser" }, { role: "giver", address: HELPER }]} />
        </Case>
        <Case name="a re-signed answer: the shaker it left out is crossed out with its share" id="route-dropped">
          <RouteProofs hands={[{ role: "raiser", address: ASKER }, { role: "shaker", address: HOLDER_A }, { role: "shaker", address: HOLDER_B, dropped: { margin: "5%" } }, { role: "giver", address: HELPER }]} />
        </Case>
      </Section>

      <Section name="ReceiptTable">
        <Case name="a thank: one pass kept nothing, one payout waits">
          <ReceiptTable rows={THANK_ROWS} decimals={DECIMALS} />
        </Case>
        <Case name="landed: the first three rows read so far">
          <ReceiptTable rows={THANK_ROWS} landed={THANK_LANDED} decimals={DECIMALS} />
        </Case>
        <Case name="a refund">
          <ReceiptTable rows={REFUND_ROWS} decimals={DECIMALS} />
        </Case>
        <Case name="a thank with no reward" id="receipt-thanks-only">
          <ReceiptTable rows={THANKS_ONLY_ROWS} decimals={DECIMALS} />
        </Case>
      </Section>

      <Section name="Mark">
        <div className="g-row">
          <Mark kind="checked" />
          <Mark kind="chain" />
          <Mark kind="waiting" />
        </div>
        <Case name="each opens its source">
          <div className="g-row items-start">
            <Mark kind="checked" source={<span className="ah-meta">{say.markSource}</span>} />
            <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">Thanked · block 1 234 · log 0</span>} />
            <Mark kind="waiting" source={<span className="ah-meta ah-meta--exact">pending(token, payee) = 1200000</span>} />
          </div>
        </Case>
      </Section>

      <Section name="Disclose">
        <p className="m-0 text-[15px] font-semibold">{say.discloseSentence}</p>
        <Disclose label={say.discloseLabel} summary="claimBps 7000 → 6800">
          <span className="ah-meta ah-meta--exact">margin = reward × (claimBps − nextClaimBps) / 10 000</span>
          <span className="ah-meta ah-meta--exact">40 × (7000 − 6800) / 10 000 = 0.8</span>
          <Mark kind="checked" />
        </Disclose>
      </Section>

      <Section name="TxRail">
        <Case name="in a block, on the local stand">
          <TxRail reached="in-block" local />
        </Case>
        <Case name="sent">
          <TxRail reached="sent" />
        </Case>
        <Case name="recorded on Ethereum">
          <TxRail reached="safe" />
        </Case>
        <Case name="final">
          <TxRail reached="final" />
        </Case>
      </Section>

      <Section name="MoneyInput">
        <MoneyCase />
      </Section>

      <Section name="AddressInput">
        <AddressCase />
      </Section>

      <Section name="PayeePicker">
        <Case name="an account is connected: Me names it, and the choice is complete" id="payee-connected">
          <PayeeCase connected />
        </Case>
        <Case name="no account, logging in takes an email: Me holds the button that logs in, and nothing is chosen" id="payee-bare">
          <PayeeCase connected={false} />
        </Case>
        <Case name="a pass that keeps nothing: nobody is named at first" id="payee-margin">
          <PayeeCase connected={false} purpose="shake" allowNone />
        </Case>
      </Section>

      <Section name="LoginWays">
        <Case name="the first screen: email, the social accounts on one line, passkey, wallets" id="login-a">
          <LoginCase />
        </Case>
        <Case name="no wallet in this browser: the wallet row opens Privy's list at once" id="login-no-wallet">
          <LoginCase found={[]} />
        </Case>
        <Case name="three wallets in this browser: their own icons at the row's end" id="login-three">
          <LoginCase found={FOUND_THREE} />
        </Case>
        <Case name="the wallet row pressed: the wallets in this browser, and any other" id="login-wallets">
          <LoginCase step={{ at: "wallets" }} />
        </Case>
        <Case name="the code from the email" id="login-code">
          <LoginCase step={{ at: "code", email: "ana@example.com" }} />
        </Case>
        <Case name="the code is in: the account is being set up" id="login-code-account">
          <LoginCase step={{ at: "code", email: "ana@example.com" }} account />
        </Case>
        <Case name="the code did not fit" id="login-code-wrong">
          <LoginCase step={{ at: "code", email: "ana@example.com" }} problem="codeWrong" />
        </Case>
        <Case name="the code fit, but logging in takes no new accounts now" id="login-no-new-accounts">
          <LoginCase step={{ at: "code", email: "ana@example.com" }} problem="noNewAccounts" />
        </Case>
        <Case name="an address longer than the screen breaks where it must" id="login-code-long">
          <LoginCase step={{ at: "code", email: `${"ana.maria.".repeat(5)}${"ana".repeat(10)}@example.com` }} />
        </Case>
        <Case name="Google pressed: the page is leaving" id="login-away">
          <LoginCase step={{ at: "away", to: "google" }} />
        </Case>
        <Case name="the passkey prompt closed with nobody in: making one is offered" id="login-passkey-none">
          <LoginCase problem="passkeyClosed" />
        </Case>
        <Case name="inside a messenger's browser: no Google" id="login-messenger">
          <LoginCase google={false} />
        </Case>
        <Case name="inside Farcaster's web client, which gave no account: that line, the email and asking again" id="login-web-client">
          <LoginCase client="Farcaster" />
        </Case>
        <Case name="inside Farcaster's web client, its own window open for long" id="login-web-client-waiting">
          <LoginCase client="Farcaster" waits />
        </Case>
        <Case name="inside Farcaster's web client, with Privy out of reach: said under the email alone" id="login-web-client-out">
          <LoginCase client="Farcaster" out={{ what: WALLET_WORDS[lang].privy.unavailable.slow, onRetry: () => undefined }} />
        </Case>
      </Section>

      <Section name="Sheet">
        <SheetCase />
      </Section>

      <Section name="Identity">
        <div className="ah-stack">
          <Identity address={ASKER} />
          <Identity address={ASKER} name={say.identityName} />
          <Identity address={ASKER} full />
        </div>
      </Section>

      <Section name="Qr">
        <Case name="a 471-byte link: a hidden hand's first link" id="qr-471">
          <Qr value={addressOf(471)} />
        </Case>
        <Case name="a 1 500-byte link: past version 25" id="qr-dense">
          <Qr value={addressOf(1500)} />
        </Case>
      </Section>

      <Section name="CostLine">
        <CostLine cost={costOf(gas, config.prices)} prices={config.prices} gas={gas} />
      </Section>

      <Section name="ErrorBand">
        <ErrorBand what={say.errorWhat} kept={say.errorKept} action={<QuietButton compact>{say.again}</QuietButton>} />
        <ErrorBand what={say.refusedWhat} kept={say.refusedKept} code="core.NotOpen" />
      </Section>

      <Section name="CopyRow">
        <Case name="a link: Copy link first, Share where the browser can, the link under them" id="copy-link">
          <CopyRow value={addressOf(60)} />
        </Case>
        <Case name="not a link: the row copies itself" id="copy-text">
          <CopyRow value={HOLDER_A} dashed={false} />
        </Case>
        <Case name="compact: one quiet line, a glyph says it copies" id="copy-compact">
          <CopyRow value={HOLDER_A} display={shortAddress(HOLDER_A)} compact />
        </Case>
      </Section>

      <Section name="MetaLine">
        <MetaLine text={say.meta} />
        <MetaLine text={say.meta} dim />
      </Section>

      <Section name="Emoji">
        <div className="g-row">
          {["✋", "🤝", "🙌", "🙏"].map((gesture, index) => (
            <span key={gesture} className="inline-flex items-center gap-2 text-[15px] font-semibold">
              <Emoji size={28}>{gesture}</Emoji>
              {say.gestures[index]}
            </span>
          ))}
        </div>
      </Section>

      <Section name="ThemeToggle">
        <div className="g-row">
          <ThemeToggle />
        </div>
      </Section>

      <TwistGallery />
    </div>
  );
}
