import type { ReactNode } from "react";

import { ComposeText } from "./Compose";
import { useWords } from "./words";

/** One message of a conversation. */
export interface ChatLine {
  id: string;
  mine: boolean;
  text: string;
  /** One quiet word under the message about where it is: "Sending…", "Not delivered yet". */
  note?: ReactNode;
}

/**
 * A conversation between the two people a Hand brought together, drawn the way a messenger draws
 * one and the same way on both sides (design/components.css, "Chat"): the reader's own messages
 * on the right, the other person's on the left, messages of one person in a row close together.
 * Which side a message stands on says whose it is, so no name is written over each one; a screen
 * reader hears the name before the words.
 *
 * `their` names the other person ("The asker", "The helper") and `peer` is what `data-from` says
 * for their messages, so a test tells the sides apart; the reader's own carry `data-from="you"`.
 */
export function Chat({ lines, label, their, peer, testId, replies }: { lines: readonly ChatLine[]; label: string; their: string; peer: string; testId?: string; replies?: number }) {
  const words = useWords().chat;
  return (
    <ol className="ah-chat" aria-label={label} data-testid={testId} data-count={lines.length} data-replies={replies}>
      {lines.map((line) => (
        <li key={line.id} className="ah-chat__line" data-from={line.mine ? "you" : peer}>
          <p className="ah-chat__bubble">
            <span className="sr-only">{line.mine ? words.you : their}: </span>
            {line.text}
          </p>
          {line.note ? <span className="ah-chat__note">{line.note}</span> : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * Where the next message is typed: one field as tall as its words, with the button that sends it
 * inside. Enter sends, Shift+Enter starts a new line. The button waits for words; `busy` holds it
 * while a message is on its way.
 */
export function ChatBox({
  value,
  onChange,
  onSend,
  label,
  maxLength,
  busy = false,
  inputTestId,
  sendTestId,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  /** What the field asks for: its placeholder and its name. */
  label: string;
  maxLength: number;
  busy?: boolean;
  inputTestId?: string;
  sendTestId?: string;
}) {
  const words = useWords().chat;
  return (
    <form
      className="ah-chatbox"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      <div className="ah-chatbox__field">
        <ComposeText
          data-testid={inputTestId}
          aria-label={label}
          placeholder={label}
          value={value}
          maxLength={maxLength}
          enterKeyHint="send"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSend();
          }}
        />
      </div>
      <button type="submit" className="ah-chatbox__send" aria-label={words.send} data-testid={sendTestId} disabled={busy || value.trim() === ""}>
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
          <path d="M10 16V4.5M4.5 10 10 4.5 15.5 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </form>
  );
}
