/**
 * What a notification says, in the languages the app speaks. The words are the glossary's
 * (docs/glossary.md: hand, answer, raiser/поднявший руку, helper/помощник, thank, tip/чаевые, payout). A notification
 * passes through the Farcaster client's servers, so it names no Hand, no title and no amount:
 * only that something came, and the person's own list it opens on (`path`). One notification may
 * stand for everything that comes until the person reads something, so its words stay true of several.
 *
 * A title fits Farcaster's 32 characters, a body its 128.
 */

export type Lang = "en" | "ru";
export const LANGS: readonly Lang[] = ["en", "ru"];

/** What happened, for whom. */
export type Happened = "answer" | "message" | "comment" | "reply" | "thanks" | "tip";

export const PATHS: Record<Happened, string> = {
  answer: "/my/raised",
  message: "/my/raised",
  comment: "/my/raised",
  reply: "/my/given",
  thanks: "/my/given",
  tip: "/my/given",
};

export const WORDS: Record<Lang, Record<Happened, { title: string; body: string }>> = {
  en: {
    answer: { title: "Your hand has an answer", body: "There may be more than one. Open aHand to read." },
    message: { title: "A new message on your hand", body: "Open aHand to read what came." },
    comment: { title: "A new comment on your hand", body: "Open aHand to read what was said." },
    reply: { title: "The raiser wrote back", body: "Open aHand to read what came." },
    thanks: { title: "You were thanked", body: "The raiser thanked you for your answer. Your payout is in aHand." },
    tip: { title: "You got a tip", body: "It is for your answer. Open aHand to see how much." },
  },
  ru: {
    answer: { title: "На вашу руку ответили", body: "Ответов может быть несколько. Откройте aHand, чтобы прочитать." },
    message: { title: "Новое сообщение по руке", body: "Откройте aHand, чтобы прочитать, что пришло." },
    comment: { title: "Новый комментарий к вашей руке", body: "Откройте aHand, чтобы прочитать." },
    reply: { title: "Поднявший руку ответил вам", body: "Откройте aHand, чтобы прочитать, что пришло." },
    thanks: { title: "Вас поблагодарили", body: "Поднявший руку поблагодарил вас за ответ. Ваша выплата видна в aHand." },
    tip: { title: "Вам дали чаевые", body: "Это за ваш ответ. Откройте aHand, чтобы увидеть, сколько." },
  },
};
