import { useState, type ReactNode } from "react";

import { useLang } from "./ambient";
import { ComposeText } from "./Compose";
import { clockTime, day, second } from "./format";
import { Linked } from "./Linked";
import { Tick } from "./Tick";
import { useWords } from "./words";

/** One message of a conversation. */
export interface ChatLine {
  id: string;
  mine: boolean;
  /** Who wrote it, over the message, where more than two people talk. */
  who?: ReactNode;
  /** Opens the one who wrote it as a person; the name is then a button. */
  onWho?: () => void;
  text: string;
  /** When it was written, in seconds, by its writer's own clock. */
  at?: number;
  /**
   * Where the reader's own message has got to, as every messenger marks it: "waiting" (nothing
   * has taken it yet), "sent" (it is on its way: one tick), "seen" (the other person wrote after
   * it, so they have it: two ticks). Nothing is claimed that is not known: two ticks stand only
   * for a message the other person has answered.
   */
  state?: "waiting" | "sent" | "seen";
  /** A line under the message for what a mark cannot say; an event's own words. */
  note?: ReactNode;
  /** Not a message: something that happened, said by `note` in the middle of the conversation, with its time. */
  event?: "tip";
  /** The other side is writing it: three dots stand in the message until its words come, as in any messenger. */
  writing?: boolean;
}

/**
 * A conversation between the two people a Hand brought together, drawn the way a messenger draws
 * one and the same way on both sides (design/components.css, "Chat"): the reader's own messages
 * on the right, the other person's on the left, messages of one person in a row close together.
 * Where everyone talks (a public Hand's comments) each message may carry its author's name (`who`),
 * and `their` is empty.
 * Which side a message stands on says whose it is, so no name is written over each one; a screen
 * reader hears the name before the words.
 *
 * In a message's corner stand its time of day and, for the reader's own, its mark. The time is
 * quiet and short; pressing it shows the exact moment with its zone, and pressing again puts the
 * short one back. A day's date stands once, over that day's first message.
 *
 * `their` names the other person ("The raiser", "The helper") and `peer` is what `data-from` says
 * for their messages, so a test tells the sides apart; the reader's own carry `data-from="you"`.
 */
export function Chat({ lines, label, their, peer, testId, replies, links = true }: { lines: readonly ChatLine[]; label: string; their: string; peer: string; testId?: string; replies?: number; /** Addresses written out in a message are links (ui/Linked.tsx): people's words, in a conversation and in comments. Off where the words are not a person's. */ links?: boolean }) {
  const words = useWords().chat;
  const lang = useLang();
  // The message whose exact time is shown: one at a time.
  const [exact, setExact] = useState<string | undefined>(undefined);
  return (
    <ol className="ah-chat" aria-label={label} data-testid={testId} data-count={lines.length} data-replies={replies}>
      {lines.map((line, index) => {
        const before = lines[index - 1];
        const date = line.at !== undefined ? day(line.at, lang) : undefined;
        const newDay = date !== undefined && (before?.at === undefined || day(before.at, lang) !== date);
        const time =
          line.at !== undefined ? (
            <button type="button" className="ah-chat__time" aria-expanded={exact === line.id} onClick={() => setExact(exact === line.id ? undefined : line.id)}>
              {exact === line.id ? second(line.at, lang) : clockTime(line.at, lang)}
            </button>
          ) : null;
        if (line.event) {
          return (
            <li key={line.id} className="ah-chat__line" data-event={line.event}>
              {newDay ? <span className="ah-chat__day">{date}</span> : null}
              <p className="ah-chat__event">
                {line.note} {time}
              </p>
            </li>
          );
        }
        return (
          <li key={line.id} className="ah-chat__line" data-from={line.mine ? "you" : peer} data-state={line.state}>
            {newDay ? <span className="ah-chat__day">{date}</span> : null}
            {line.who && !line.mine ? (
              <span className="ah-chat__who">
                {line.onWho ? (
                  <button type="button" className="ah-person-link" onClick={line.onWho}>
                    {line.who}
                  </button>
                ) : (
                  line.who
                )}
              </span>
            ) : null}
            <p className="ah-chat__bubble">
              {line.mine || their ? <span className="sr-only">{line.mine ? words.you : their}: </span> : null}
              {line.writing ? (
                <span className="ah-chat__writing" role="img" aria-label={words.writing}>
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                links ? <Linked text={line.text} /> : line.text
              )}
              {line.at !== undefined || line.state ? (
                <span className="ah-chat__meta">
                  {time}
                  {line.state ? <Mark state={line.state} label={words[line.state]} /> : null}
                </span>
              ) : null}
            </p>
            {line.note ? <span className="ah-chat__note">{line.note}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** One tick, two ticks, or a small clock while nothing has taken the message yet. The word is for a screen reader and a pointer. */
function Mark({ state, label }: { state: "waiting" | "sent" | "seen"; label: string }) {
  return (
    <span className="ah-chat__mark" role="img" aria-label={label} title={label}>
      {state === "waiting" ? (
        <svg viewBox="0 0 20 12" width="18" height="11" aria-hidden="true" focusable="false">
          <circle cx="14" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M14 3.4V6l1.9 1.3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <Tick second={state === "seen"} width={18} height={11} />
      )}
    </span>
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
      {/* The press leaves the caret in the field: with it gone a pinned bar would come back and move the
          button from under the finger, and a phone would put its keyboard away between two messages. */}
      <button type="submit" className="ah-chatbox__send" onMouseDown={(event) => event.preventDefault()} aria-label={words.send} data-testid={sendTestId} disabled={busy || value.trim() === ""}>
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
          <path d="M10 16V4.5M4.5 10 10 4.5 15.5 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </form>
  );
}
