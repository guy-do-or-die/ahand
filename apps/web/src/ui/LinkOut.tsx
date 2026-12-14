import { useState, type ReactNode } from "react";

import { TID } from "../testids";
import { useLens } from "./ambient";
import { CopyRow, type Casting } from "./CopyRow";
import { Qr } from "./Qr";
import { QuietButton } from "./QuietButton";
import { Row, Rows } from "./Rows";
import { Sheet } from "./Sheet";
import { useWords } from "./words";

/**
 * A ready link and the ways to hand it on: the one drawing of it, whichever screen made the link
 * (a Hand just raised, a link shown again, a Shake, an answer that has to go by hand). First the
 * link's own action ("Copy link", and "Share" where the system can; inside a Farcaster client the
 * buttons of `linkWays`, ui/CopyRow.tsx), then one quiet row, "Other ways", that opens the lesser
 * ways as a list in a sheet: the code to scan, the long link, and whatever else the screen adds
 * (`children`: rows of ui/Rows.tsx). The link as text is the lens's (ui/CopyRow.tsx), the rest
 * stands in both views (docs/phone.md).
 *
 * The code opens in a sheet over the page, at a size a camera reads, and closing it leaves the
 * page as it was: a code drawn inside the list would push the list apart. The code on paper is
 * the same code in another place, so the way to print it stands under it (`onPrint`) and not as
 * a row of its own.
 *
 * A screen that makes a new address may hand a short link for it too (`short`, from
 * short-view.tsx). Until that is settled the copy row waits, so what is copied never changes under
 * the finger. Once made, the short link is what is copied and coded, with one line on when to open
 * it, and the long address is a row in the list that opens it in a sheet: it can run to thousands
 * of characters, and drawn in the page it would push everything apart. When none could be made,
 * the long address is copied and coded as always, with a line saying so. Printing stays with the
 * long address (the print page reads it itself): paper is kept longer than relays promise.
 */

/** The short link of a new address: still being made, made (what it copies and what its code holds), or none. */
export type ShortOut = { status: "making" } | { status: "made"; address: string; qr: string } | { status: "none" };

export function LinkOut({
  address,
  qr,
  line,
  shareText,
  qrNote,
  copyTestId,
  qrTestId,
  onPrint,
  printTestId,
  onCopied,
  short,
  casting,
  children,
}: {
  /** The link as text: what is copied and shared. */
  address: string;
  /** What the code carries (the site's part, then the link as digits); without it no code is offered. */
  qr?: string;
  /** One sentence over the link: who to send it to. */
  line?: ReactNode;
  /** What "Share" sends of the link it is given, when it is more than the link. */
  shareText?: (address: string) => string;
  /** One line under the code, for what the code is. */
  qrNote?: ReactNode;
  copyTestId?: string;
  qrTestId?: string;
  /** Takes the person to where the code is printed; without it no print is offered. */
  onPrint?: () => void;
  printTestId?: string;
  onCopied?: () => void;
  /** The short link made beside `address`; without it the block is the long address alone. */
  short?: ShortOut;
  /** Who may see the link where a Farcaster client can send it (passed to `CopyRow`). */
  casting?: Casting;
  /** More rows for the list under the link. */
  children?: ReactNode;
}) {
  const words = useWords().link;
  const lens = useLens();
  const [code, setCode] = useState(false);
  const [long, setLong] = useState(false);
  const [ways, setWays] = useState(false);
  const made = short?.status === "made" ? short : undefined;
  const settled = short?.status !== "making";
  // What is copied and what the code holds: the short ones once made, else the long ones.
  const shown = made ? made.address : address;
  const shownQr = made ? made.qr : qr;
  const copyRow = (value: string) => <CopyRow value={value} {...(shareText ? { shareText: shareText(value) } : {})} {...(onCopied ? { onCopied } : {})} {...(casting ? { casting } : {})} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {line ? <p className="ah-label m-0">{line}</p> : null}
        <div data-testid={copyTestId}>
          {short === undefined ? (
            copyRow(address)
          ) : !settled ? (
            <p className="ah-meta m-0" role="status" data-testid={TID.short.making}>
              {words.short.making}
            </p>
          ) : (
            <div className="flex flex-col gap-2" data-testid={TID.short.row} data-value={short.status}>
              {copyRow(shown)}
              {made ? (
                <p className="ah-label m-0">{words.short.hint}</p>
              ) : (
                <p className="ah-label m-0" data-testid={TID.short.failed}>
                  {words.short.failed}
                </p>
              )}
              {made && lens ? <p className="ah-meta m-0">{words.short.lens}</p> : null}
            </div>
          )}
        </div>
      </div>
      {/* The other ways are lesser ways on: one quiet row under the link's action, which opens them
          as a list in a sheet, so the screen keeps one thing to do and none of them is out of reach
          (docs/phone.md). The code and the long link open in a sheet of their own. */}
      {(shownQr && settled) || made || children ? (
        <Rows label={words.more}>
          <Row label={words.more} testId={TID.kit.linkMore} expanded={ways} onPress={() => setWays(true)} />
        </Rows>
      ) : null}
      {ways ? (
        <Sheet label={words.more} onClose={() => setWays(false)}>
          <Rows label={words.more}>
            {shownQr && settled ? (
              <Row
                label={words.showQr}
                {...(qrTestId ? { testId: qrTestId } : {})}
                expanded={code}
                onPress={() => {
                  setWays(false);
                  setCode(true);
                }}
              />
            ) : null}
            {made ? (
              <Row
                label={words.short.long}
                testId={TID.short.long}
                expanded={long}
                onPress={() => {
                  setWays(false);
                  setLong(true);
                }}
              />
            ) : null}
            {/* A screen's own row closes the list as it acts, as the code and the long link do: one
                that leaves the page (Add a reminder) finds the hand, not the list, on Back. On the
                way up, after the row's own press: closed on the way down, the row is gone before it. */}
            <div className="contents" onClick={() => setWays(false)}>
              {children}
            </div>
          </Rows>
        </Sheet>
      ) : null}
      {shownQr && code ? (
        <Sheet label={words.qrTitle} onClose={() => setCode(false)}>
          <div className="ah-qr-sheet" data-testid={qrTestId ? `${qrTestId}-code` : undefined}>
            <Qr value={shownQr} />
            {/* The screen's line is about the long address's code; the short one's is when to open it. */}
            {made ? <p className="ah-label m-0">{words.short.hint}</p> : qrNote ? <p className="ah-label m-0">{qrNote}</p> : null}
            {onPrint ? (
              <QuietButton
                compact
                variant="text"
                data-testid={printTestId}
                onClick={() => {
                  setCode(false);
                  onPrint();
                }}
              >
                {words.print}
              </QuietButton>
            ) : null}
          </div>
        </Sheet>
      ) : null}
      {made && long ? (
        <Sheet label={words.short.long} onClose={() => setLong(false)}>
          <div className="flex flex-col gap-2" data-testid={TID.short.longRow}>
            {copyRow(address)}
            <p className="ah-label m-0">{words.short.longHint}</p>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
