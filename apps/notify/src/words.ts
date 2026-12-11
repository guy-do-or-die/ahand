/**
 * What a notification says, in the languages the app speaks. The words are the glossary's
 * (docs/glossary.md: hand, answer, asker/автор, helper/помощник, thank, payout). A notification
 * passes through the Farcaster client's servers, so it names no Hand, no title and no amount:
 * only that something came, and the person's own list it opens on (`path`).
 *
 * A title fits Farcaster's 32 characters, a body its 128.
 */

export type Lang = "en" | "ru";
export const LANGS: readonly Lang[] = ["en", "ru"];

/** What happened, for whom. */
export type Happened = "answer" | "message" | "reply" | "thanks";

export const PATHS: Record<Happened, string> = {
  answer: "/my/raised",
  message: "/my/raised",
  reply: "/my/given",
  thanks: "/my/given",
};

export const WORDS: Record<Lang, Record<Happened, { title: string; body: string }>> = {
  en: {
    answer: { title: "Your hand has an answer", body: "Open aHand to read it." },
    message: { title: "A new message on your hand", body: "The helper wrote to you. Open aHand to read it." },
    reply: { title: "The asker wrote back", body: "Open aHand to read the reply." },
    thanks: { title: "You were thanked", body: "The asker thanked you for your answer. Your payout is in aHand." },
  },
  ru: {
    answer: { title: "На вашу руку ответили", body: "Откройте aHand, чтобы прочитать ответ." },
    message: { title: "Новое сообщение по руке", body: "Помощник написал вам. Откройте aHand, чтобы прочитать." },
    reply: { title: "Автор руки ответил вам", body: "Откройте aHand, чтобы прочитать ответ." },
    thanks: { title: "Вас поблагодарили", body: "Автор руки поблагодарил вас за ответ. Ваша выплата видна в aHand." },
  },
};
