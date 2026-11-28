import { useState, type ReactNode } from "react";

import { CopyRow } from "./CopyRow";
import { Qr } from "./Qr";
import { QuietButton } from "./QuietButton";
import { Row, Rows } from "./Rows";
import { Sheet } from "./Sheet";
import { useWords } from "./words";

/**
 * A ready link and the ways to hand it on: the one drawing of it, whichever screen made the link
 * (a Hand just raised, a link shown again, a Shake, an answer that has to go by hand). First the
 * link's own action ("Copy link", and "Share" where the system can), then a short list of quiet
 * rows: the code to scan, and whatever else the screen adds (`children`: rows of ui/Rows.tsx).
 *
 * The code opens in a sheet over the page, at a size a camera reads, and closing it leaves the
 * page as it was: a code drawn inside the list would push the list apart. The code on paper is
 * the same code in another place, so the way to print it stands under it (`onPrint`) and not as
 * a row of its own.
 */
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
  children,
}: {
  /** The link as text: what is copied and shared. */
  address: string;
  /** What the code carries (the site's part, then the link as digits); without it no code is offered. */
  qr?: string;
  /** One sentence over the link: who to send it to. */
  line?: ReactNode;
  /** What "Share" sends, when it is more than the link. */
  shareText?: string;
  /** One line under the code, for what the code is. */
  qrNote?: ReactNode;
  copyTestId?: string;
  qrTestId?: string;
  /** Takes the person to where the code is printed; without it no print is offered. */
  onPrint?: () => void;
  printTestId?: string;
  onCopied?: () => void;
  /** More rows for the list under the link. */
  children?: ReactNode;
}) {
  const words = useWords().link;
  const [code, setCode] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {line ? <p className="ah-label m-0">{line}</p> : null}
        <div data-testid={copyTestId}>
          <CopyRow value={address} {...(shareText ? { shareText } : {})} {...(onCopied ? { onCopied } : {})} />
        </div>
      </div>
      {qr || children ? (
        <Rows label={words.more}>
          {qr ? <Row label={words.showQr} {...(qrTestId ? { testId: qrTestId } : {})} expanded={code} onPress={() => setCode(true)} /> : null}
          {children}
        </Rows>
      ) : null}
      {qr && code ? (
        <Sheet label={words.qrTitle} onClose={() => setCode(false)}>
          <div className="ah-qr-sheet" data-testid={qrTestId ? `${qrTestId}-code` : undefined}>
            <Qr value={qr} />
            {qrNote ? <p className="ah-label m-0">{qrNote}</p> : null}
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
    </div>
  );
}
