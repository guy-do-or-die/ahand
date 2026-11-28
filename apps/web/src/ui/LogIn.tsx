import { clsx } from "../lib/clsx";
import { QuietButton } from "./QuietButton";
import { useWords } from "./words";

export interface LogInProps {
  /** What the press does: the caller opens the way in (the wallet layer's sheet, or the shell's). */
  onPress: () => void;
  /** In the header the control is drawn at the header's height. */
  place?: "screen" | "header";
  disabled?: boolean;
  testId?: string;
  className?: string;
}

/**
 * The way in, drawn once: one control under one name, "Log in", in the header and on every screen
 * that needs an account and has none. It carries no code of the wallet layer, so the header can
 * draw it before any of that is loaded. What the press opens is the caller's: a screen uses
 * `LogInButton` (wallet/ConnectSheet.tsx), which opens the way in itself, and the header hands
 * the press to the shell.
 */
export function LogIn({ onPress, place = "screen", disabled, testId, className }: LogInProps) {
  const words = useWords();
  if (place === "header") {
    return (
      <button type="button" className={clsx("ah-head-login", className)} aria-haspopup="dialog" data-testid={testId} disabled={disabled} onClick={onPress}>
        {words.logIn}
      </button>
    );
  }
  return (
    <QuietButton compact aria-haspopup="dialog" data-testid={testId} disabled={disabled} onClick={onPress} {...(className ? { className } : {})}>
      {words.logIn}
    </QuietButton>
  );
}
