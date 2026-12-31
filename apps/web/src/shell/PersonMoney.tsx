import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isAddressEqual, zeroAddress, type Address } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, useCost } from "../chain";
import { config, PAYEE_CONTRACTS, TESTNET, type TokenConfig } from "../config";
import { t, useLang } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { TID } from "../testids";
import { ActButton, AddressInput, CostLine, costMoney, ErrorBand, ethText, MoneyInput, QuietButton, TxRail, money, payeeOf, shortAddress, useLens, type AddressReading, type MoneyReading, Loading } from "../ui";
import { addMoneyByCard, transferredProbe, useKeptSend, useUsdcPayer, useWallet, sentWhere, transferredProbeOfIntent, withdrawnEffect, type SendResult } from "../wallet";
import { calm, drawIn, follow, reveal } from "../ui/reveal";
import { Go } from "../ui/Sectioned";
import { cardLineOf, mostToSend, outFailureOf, transferCall, type OutFailure } from "./money";
import { Faucets } from "./OnExplorer";
import { asideWhile, personShown } from "./person";
import { SendNote } from "./SendNote";

/**
 * "Add money" and "Take out", in the balance's own line in the viewer's sheet (shell/PersonSheet.tsx
 * `Money`): the sum on the left, the two words on the right as quiet text actions (ui/QuietButton,
 * `text`), and on a narrow screen with a long sum the two under it. One opens at a time, under
 * that line, and its word is then underlined in ink.
 *
 * Add money has two ways. By card: Privy's funding window, for an account whose wallet Privy keeps,
 * where a payment service Privy works with takes the card and sends the token here; neither the
 * money nor the person's details pass through this site. No such service delivers test money, so on
 * a test network the free faucets stand in its place. From another app: the person's address
 * (already at the top of the sheet, with its QR behind the code mark there) with the network named,
 * and under the lens the token's exact address.
 *
 * Take out: the address entry of "Somewhere else" (ui/AddressInput, the same field /pass, /give and
 * /waiting use), an amount, its cost, and a plain transfer of the token through `useKeptSend`. The
 * cost is paid in ETH, and an account with none is told so before anything is pressed. An account
 * that pays its gas in USDC (wallet/userop.ts) needs no ETH, and the amount leaves room for that
 * cost (money.ts `mostToSend`). The send is kept on the device until it ends, as /waiting's is:
 * the sheet closes with one press and the page may be reloaded, and Take out opened again follows
 * the transfer that is on its way with its button held, never offering it a second time.
 */
export function MoneyWays({ address, token, held, sum, under }: { address: Address; token: TokenConfig; held: bigint | undefined; /** The balance, drawn in the pair's line. */ sum: ReactNode; /** What stands between that line and the way that is open. */ under?: ReactNode }) {
  // Back from the card window: the sheet opens again with Add money open, then says how it went.
  const [open, setOpen] = useState<"add" | "out" | undefined>(() => {
    const back = card.back;
    card = { ...card, back: false };
    return back ? "add" : undefined;
  });
  // Opened by a press, the way is drawn in and brought into view with the word that opened it, and
  // kept there while it grows (its cost comes in) until the reader moves the page or takes a field
  // in it (ui/reveal.ts). Back from the card window it stands open with nothing moved.
  const heads = { add: useRef<HTMLButtonElement>(null), out: useRef<HTMLButtonElement>(null) };
  const part = useRef<HTMLDivElement>(null);
  const partId = useId();
  const pressed = useRef(false);
  useLayoutEffect(() => {
    const head = open ? heads[open].current : null;
    if (!head || !pressed.current || !part.current) return;
    pressed.current = false;
    drawIn(part.current);
    reveal(head, part.current, { smooth: !calm() });
    return follow(head, part.current, !calm());
  }, [open]);
  const toggle = (way: "add" | "out") => {
    pressed.current = open !== way;
    setOpen((now) => (now === way ? undefined : way));
  };
  const word = (way: "add" | "out") => ({ ref: heads[way], "aria-expanded": open === way, "aria-controls": open === way ? partId : undefined, onClick: () => toggle(way) });
  return (
    <>
      <div className="ah-person__money">
        {sum}
        <span role="group" aria-label={t("common.person.money")} className="ah-person__ways">
          <QuietButton compact variant="text" discloses {...word("add")} data-testid={TID.shell.personAdd}>
            {t("common.person.money.add")}
          </QuietButton>
          <QuietButton compact variant="text" discloses {...word("out")} data-testid={TID.shell.personOut}>
            {t("common.person.money.out")}
          </QuietButton>
        </span>
      </div>
      {under}
      {open ? (
        <div ref={part} id={partId}>
          {open === "add" ? <AddMoney address={address} token={token} /> : <TakeOut address={address} token={token} held={held} />}
        </div>
      ) : null}
    </>
  );
}

/**
 * The card window and the sheet. Privy's window cannot stand over the sheet (a modal <dialog> sits
 * in the browser's top layer), so the sheet steps aside while it is open (person.ts `asideWhile`,
 * as for "Add a passkey") and comes back with Add money open; a moment later the line under the
 * button says how it went, so a screen reader hears the change (shell/passkey.tsx does the same).
 */
type CardLine = ReturnType<typeof cardLineOf>;
let card: { back: boolean; line: CardLine } = { back: false, line: undefined };
const cardListeners = new Set<() => void>();
const SAY_AFTER_MS = 100;

function setCard(next: typeof card): void {
  card = next;
  for (const listener of [...cardListeners]) listener();
}

/** Forgets the card window's line: the sheet calls it when it closes, so the line belongs to one visit. */
export function clearCardLine(): void {
  if (card.back || card.line) setCard({ back: false, line: undefined });
}

function useCardLine(): CardLine {
  return useSyncExternalStore(
    (listener) => {
      cardListeners.add(listener);
      return () => cardListeners.delete(listener);
    },
    () => card.line,
    () => undefined,
  );
}

async function payByCardAside(): Promise<void> {
  setCard({ back: true, line: undefined });
  const outcome = await asideWhile(() => addMoneyByCard("usdc"));
  await new Promise((resolve) => setTimeout(resolve, SAY_AFTER_MS));
  if (personShown()?.who === "me") setCard({ ...card, line: cardLineOf(outcome) });
}

/**
 * Whether one real purchase through the card window has gone through on the site's real network. Until
 * it has, the window is not offered: its "Paid. The money arrives here in a few minutes." was never seen
 * with real money. Set to true by the commit that records that purchase.
 */
const CARD_TRIED = false;

/** The card window is offered for a wallet Privy keeps, on a real network once a purchase there was tried, for a token Privy's providers sell. */
function cardOffered(email: boolean | undefined, token: TokenConfig): boolean {
  return CARD_TRIED && config.privy !== undefined && !TESTNET && email === true && token.kind === "usdc";
}

function AddMoney({ address, token }: { address: Address; token: TokenConfig }) {
  const wallet = useWallet();
  const lens = useLens();
  const line = useCardLine();
  const network = chainName(config.chain);
  return (
    <div className="flex flex-col gap-3" data-testid={TID.shell.personAddWays}>
      {cardOffered(wallet.email, token) ? (
        <div className="flex flex-col gap-1.5">
          <QuietButton
            className="self-start"
            data-testid={TID.shell.personCard}
            onClick={() => void payByCardAside()}
          >
            {t("common.person.money.card")}
          </QuietButton>
          <p className="ah-label m-0" role="status">
            {t(line ?? "common.person.money.card.note")}
          </p>
        </div>
      ) : (
        <Faucets />
      )}
      <p className="ah-label m-0" data-testid={TID.shell.personOtherApp}>
        {t("common.person.money.otherApp", { network, symbol: token.symbol })}
      </p>
      {lens ? (
        <div className="flex flex-col gap-2">
          <p className="ah-meta ah-meta--exact m-0 break-all">{t("common.person.money.lens.where", { chainId: String(config.chain.id), symbol: token.symbol, token: token.address })}</p>
        </div>
      ) : null}
    </div>
  );
}

function TakeOut({ address, token, held }: { address: Address; token: TokenConfig; held: bigint | undefined }) {
  const payer = useUsdcPayer();
  const inUsdc = payer !== undefined && isAddressEqual(payer, address);
  // What a transfer costs this account in USDC, read once, before there is an address to send to: a transfer of the least to itself.
  const usual = useCost(inUsdc && held ? [transferCall(token.address, address, 1n)] : undefined, address);
  if (held === undefined) return null;
  if (usual.status === "checking") return <Loading>{t("common.cost.checking")}</Loading>;
  return <TakeOutForm address={address} token={token} held={held} inUsdc={inUsdc} most={mostToSend(held, usual.status === "ok" ? usual.usdc?.amount : undefined)} />;
}

/** `most`: the most that can be sent, with the cost paid beside it. `inUsdc`: the cost is paid in USDC, so no ETH is asked for. */
function TakeOutForm({ address, token, held, inUsdc, most }: { address: Address; token: TokenConfig; held: bigint; inUsdc: boolean; most: bigint }) {
  const lang = useLang();
  const [reading, setReading] = useState<AddressReading>({ status: "empty" });
  const [amount, setAmount] = useState<MoneyReading>({ status: "empty" });
  const [failure, setFailure] = useState<{ what: OutFailure; extra?: string; said?: string } | undefined>();
  const [sent, setSent] = useState<{ amount: bigint; to: Address } | undefined>();
  // What the account can pay the cost with, read on every block.
  const eth = useBlockRead(`person-eth:${config.chain.id}:${address}`, () => clientOf(config.chain.id).getBalance({ address }));

  const to = payeeOf(reading);
  const value = amount.status === "ok" && amount.amount > 0n ? amount.amount : undefined;
  const call = useMemo(() => (to && value !== undefined ? transferCall(token.address, to, value) : undefined), [to, value, token.address]);
  const kept = useKeptSend(`transfer:${config.chain.id}:${address.toLowerCase()}:${token.address.toLowerCase()}`, { transfer: { ofIntent: transferredProbeOfIntent(token.address) } }, (result, intent) => {
    const gone = sentWhere(intent);
    if (!result.ok) failed(result);
    else if (gone) setSent(gone);
  });
  const tx = kept.tx;
  // A transfer found on the device: the fields hold where it went and how much, never the whole balance beside the words about it.
  const found = kept.followed && sentWhere(kept.followed);
  const busy = kept.holding || (tx.state.phase !== "idle" && tx.state.phase !== "done" && tx.state.phase !== "failed");
  const broke = eth.data === 0n && !inUsdc;
  const cost = useCost(call && !broke && !busy && !sent ? [call] : undefined, address);
  const network = chainName(config.chain);

  if (held === 0n && !busy && !sent) {
    return (
      <p className="ah-label m-0" data-testid={TID.shell.personOutNone}>
        {t("common.person.money.out.none")}
      </p>
    );
  }

  async function go() {
    if (!call || !to || value === undefined || busy) return;
    setFailure(undefined);
    const result = await kept.send([call], { steps: [{ action: "transfer", effect: withdrawnEffect(to, value), probe: transferredProbe(token.address, to, value) }] });
    if (result.ok) return setSent({ amount: value, to });
    failed(result);
  }

  function failed(result: Exclude<SendResult, { ok: true }>) {
    const what = outFailureOf(result);
    const extra = result.reason === "short-eth" ? ethText(result.need - result.have, lang) : result.reason === "short-gas" ? costMoney(result.gas, 6, lang) : undefined;
    setFailure(what && { what, ...(extra ? { extra } : {}), ...(result.said ? { said: result.said } : {}) });
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-2" data-testid={TID.shell.personOutSent}>
        <p className="ah-label m-0" role="status">
          {t("common.person.money.out.sent", { amount: money(sent.amount, token.decimals, lang, { cents: true }), to: shortAddress(sent.to) })}
        </p>
        {tx.state.reached ? <TxRail reached={tx.state.reached} local={!config.chain.hasL1} /> : null}
      </div>
    );
  }

  // Why it did not go, or cannot: one reason at a time, over the button (ui/Sectioned.tsx `Go`).
  const no = failure ?? (!busy && !broke && (cost.status === "refused" || cost.status === "failed") ? { what: "common.person.money.out.refused" as const } : undefined);
  const why = no ? (
    <div data-testid={TID.shell.personOutError} data-value={no.what}>
      <ErrorBand what={t(no.what, { network, ...("extra" in no && no.extra ? { extra: no.extra } : {}) })} {...("said" in no && no.said ? { code: no.said } : {})} />
    </div>
  ) : kept.unknown ? (
    <SendNote lost {...(kept.said ? { said: kept.said } : {})} stop={kept.stopWaiting} testId={TID.shell.personOutUnknown} />
  ) : kept.resumed && busy ? (
    <SendNote lost={false} stop={kept.stopWaiting} again testId={TID.shell.personOutInFlight} />
  ) : undefined;

  return (
    <div className="flex flex-col gap-3" data-testid={TID.shell.personOutForm}>
      <div data-testid={TID.shell.personOutTo}>
        <AddressInput
          key={found ? "found" : "new"}
          {...(found ? { initial: found.to } : {})}
          label={t("common.person.money.out.to")}
          ctx={{ core: CANONICAL_CORE ?? zeroAddress, raiser: zeroAddress, token: token.address, ...PAYEE_CONTRACTS }}
          hint={t("common.person.money.out.toHint", { network })}
          onReading={setReading}
          sending
          disabled={busy}
        />
      </div>
      <MoneyInput
        key={found ? "found" : "new"}
        label={t("common.person.money.out.amount")}
        decimals={token.decimals}
        max={most}
        {...(found ? { initial: found.amount } : held > 0n ? { initial: most } : {})}
        onReading={setAmount}
        disabled={busy}
      />
      {broke ? (
        <div className="flex flex-col gap-1.5" data-testid={TID.shell.personOutNoEth}>
          <p className="ah-label m-0">{t("common.person.money.out.noEth")}</p>
          <Faucets />
        </div>
      ) : busy ? null : cost.status === "ok" ? (
        <div data-testid={TID.kit.costLine}>
          <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
        </div>
      ) : cost.status === "offline" ? (
        <p className="ah-label m-0">{t("common.time.offline")}</p>
      ) : call ? (
        <Loading>{t("common.cost.checking")}</Loading>
      ) : null}
      {/* What the button still waits for stands over it, one reason at a time, as on every screen's action
          (docs/phone.md). A refused address says why in its own field. */}
      {!busy && !call && reading.status === "empty" ? (
        <p className="ah-label m-0" data-testid={TID.shell.personOutWaiting} data-value="to">
          {t("common.person.money.out.needTo")}
        </p>
      ) : !busy && !call && to && value === undefined ? (
        <p className="ah-label m-0" data-testid={TID.shell.personOutWaiting} data-value="amount">
          {t("common.person.money.out.needAmount")}
        </p>
      ) : null}
      <Go pinned={false} said={why}>
        <ActButton
          hold
          variant="amber"
          data-testid={TID.shell.personOutSend}
          disabled={busy || broke || !call || cost.status !== "ok"}
          data-held={busy ? "true" : "false"}
          onClick={() => void go()}
        >
          {/* The word in the balance's line opens this form, and this one sends: two names, so neither is taken for the other. */}
          {t("common.person.money.out.send")}
        </ActButton>
      </Go>
      {/* Whether it went out is not known: no rail, whose first word is "Sent". */}
      {busy && !kept.unknown && tx.state.reached ? <TxRail reached={tx.state.reached} local={!config.chain.hasL1} /> : null}
    </div>
  );
}
