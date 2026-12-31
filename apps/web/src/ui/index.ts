/**
 * The shared UI kit. A screen imports from here and from nowhere deeper.
 * Words and language: every component that speaks takes its language from <html lang> (or the
 * nearest <Ambient>) and its sentences from ui/words.data.ts. The lens: <html data-lens="on">.
 */
export { Ambient, useLang, useLens, type AmbientValue, type Lang } from "./ambient";
export { WORDS, useWords, wordsOf, type Words } from "./words";
export { atLeast, costMoney, count, ethText, day, daysTo, inBothZones, minute, money, moneyExact, percent, second, shortAddress, unitsText } from "./format";

export { AddressInput, type AddressInputProps } from "./AddressInput";
export { Flip, type FlipProps } from "./Flip";
export { RouteProofs, type RouteProofsProps, type SignedRoute } from "./RouteProofs";
export { routeHandsOf, type LeftOut, type RouteHand } from "./route-hands";
export { Chat, ChatBox, type ChatLine } from "./Chat";
export { ChipRow, type ChipOption, type ChipRowProps } from "./ChipRow";
export { useSideSwipe } from "./sideSwipe";
export { castingOf, CopyRow, type Casting, type CopyRowProps } from "./CopyRow";
export { CostLine, type CostLineProps } from "./CostLine";
export { RaiserText, HandCard, HandPicture, handDescriptionOf, type HandCardProps, type HandDescription } from "./HandCard";
export { Disclose, type DiscloseProps } from "./Disclose";
export { Figure, Source, type SourceProps } from "./Source";
export { Addr, addrsIn } from "./Addr";
export { useOpenOne } from "./open-one";
export { Emoji } from "./Emoji";
export { GESTURE_EMOJI, GESTURE_KEYFRAMES, GESTURE_WORD, GestureEmoji, GestureWord, gestureEmoji, type GestureKind } from "./Gesture";
export { ErrorBand, type ErrorBandProps } from "./ErrorBand";
export { Identity, type IdentityProps } from "./Identity";
export { PayeePicker, payeeSummary, type PayeePickerProps } from "./PayeePicker";
export { Logo } from "./Logo";
export { Mark, type MarkKind, type MarkProps } from "./Mark";
export { SignalRing } from "./SignalRing";
export { Proof, ProofPage, useShown, type ProofProps } from "./Proof";
export { MetaLine } from "./MetaLine";
export { MoneyInput, type MoneyInputProps } from "./MoneyInput";
export { Qr, type QrProps } from "./Qr";
export { QuietButton, type QuietButtonProps } from "./QuietButton";
export { ReceiptTable, type ReceiptTableProps } from "./ReceiptTable";
export { RewardBar, type RewardBarProps } from "./RewardBar";
export { Sheet, type SheetProps } from "./Sheet";
export { SwipeButton, type Gesture, type SwipeButtonProps } from "./SwipeButton";
export { ThemeToggle } from "./ThemeToggle";
export { Tick } from "./Tick";
export { Title } from "./Title";
export { TxRail, type TxRailProps, type TxReached } from "./TxRail";

export { amountsIn, payeeOf, readAddress, readRaiserWords, readMoney, type AddressReading, type MentionedAmount, type MoneyReading, type PayeeContext, type WordsPiece, type WordsReading } from "./judge";
export type { GiveSigning, PayeeChoice, Picked } from "./payee";
export { QR_MAX_VERSION, QR_MIN_PIXELS_PER_MODULE, QR_QUIET_MODULES, qrOf, qrSegments, type QrCode } from "./qr-code";
export { lineLanded, receiptAmounts, receiptLines, type ReceiptAmounts, type ReceiptLine, type ReceiptLines } from "./receipt";
export { Linked } from "./Linked";
export { linksIn, type WordsLink, type WordsPart } from "./links";
export { Chevron, OPENED, Row, Rows } from "./Rows";
export { LinkOut, type ShortOut } from "./LinkOut";
export { Dots, Loading } from "./Loading";
export { ActButton } from "./ActButton";
export { Busy, Carried, stepOf, underWay } from "./Busy";
export { StepList, type StepItem } from "./StepList";
export { WindowWhy } from "./WindowWhy";
export { TermPick } from "./TermPick";
export { LogIn, type LogInProps } from "./LogIn";
