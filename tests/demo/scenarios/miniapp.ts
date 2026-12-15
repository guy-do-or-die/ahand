import { defineScenario } from "../engine/scenario";

const DENTIST = "Who knows an English-speaking dentist who can see me this weekend?";
const REPLY = "Thank you! Could you send me her number? Mine is +1 555 0134.";
const BACK = "Dr. Lee: +1 555 0187, Saturdays 10 to 2. Mine is +1 555 0162.";

/**
 * The flagship loop inside Farcaster clients: each person's phone runs a client with aHand as a
 * mini app (engine/farcaster.ts). The app is in with the client's own account, so nobody logs in;
 * "Post" opens the client's composer, and the next person opens aHand from the cast's card.
 */
export const miniapp = defineScenario({
  id: "miniapp",
  title: "Inside a Farcaster client: raise, cast, shake, give, thank",
  titleRu: "Внутри клиента Farcaster: поднять руку, выложить в ленту, передать, помочь, поблагодарить",
  story:
    "Maya, Alex and Aiko each have a Farcaster client, with aHand inside as a mini app and their own account in it. Maya raises a hand and casts it. Alex opens aHand from the cast, shakes it on with a 10% margin and casts it on. Aiko opens it from Alex's cast and answers. Maya and Aiko trade numbers in the app's chat, and Maya thanks her: one transaction pays Aiko and Alex.",
  storyRu:
    "У Майи, Алекса и Айко есть клиент Farcaster, внутри него aHand как мини-приложение и их собственный аккаунт. Майя поднимает руку и выкладывает её в ленту. Алекс открывает aHand из её поста, передаёт руку дальше, оставляя себе 10%, и тоже выкладывает её в ленту. Айко открывает её из поста Алекса и отвечает. Майя и Айко обмениваются номерами в чате приложения, и Майя благодарит её: одна транзакция платит и Айко, и Алексу.",
  covers: ["uc:chain", "uc:household", "flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand"],
  tags: ["miniapp", "farcaster", "core-loop"],
  personas: {
    nina: { name: "Maya", role: "raiser", wallet: { kind: "farcaster", account: 1 } },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "farcaster", account: 2 } },
    gina: { name: "Aiko", role: "giver", wallet: { kind: "farcaster", account: 4 } },
  },
  steps: [
    {
      do: "say",
      caption: "Three people, three phones. In each, a Farcaster client with aHand inside, already in with its own account.",
      captionRu: "Три человека, три телефона. В каждом клиент Farcaster, внутри aHand, сразу со своим аккаунтом.",
    },
    {
      who: "nina",
      do: "raise",
      title: DENTIST,
      details: "A tooth hurts since yesterday. Any part of town is fine.",
      titleRu: "Кто знает стоматолога, который говорит по-английски и примет на этих выходных?",
      detailsRu: "Зуб болит со вчерашнего дня. Район любой.",
      reward: "20",
      visibility: "unlisted",
      as: "dentist",
    },
    {
      who: "alex",
      do: "open",
      link: "dentist",
      from: "nina",
      caption: "Maya casts the link; Alex sees the cast in his feed and opens aHand from its card",
      captionRu: "Майя выкладывает ссылку в ленту, Алекс видит пост и открывает aHand из карточки",
    },
    { who: "alex", do: "shake", marginBps: 1000, payee: "wallet", as: "dentist-via-alex" },
    {
      who: "gina",
      do: "open",
      link: "dentist-via-alex",
      from: "alex",
      caption: "Alex casts it on; Aiko opens aHand from his cast: two hands on the route",
      captionRu: "Алекс выкладывает её дальше, Айко открывает aHand из его поста: на пути две руки",
    },
    {
      who: "gina",
      do: "give",
      words: "My dentist near the central station speaks English and works on Saturdays. I'll send you her number.",
      wordsRu: "Мой стоматолог у центрального вокзала говорит по-английски и работает по субботам. Пришлю её номер.",
      payee: "wallet",
    },
    { who: "nina", do: "read-answers", hand: "dentist" },
    { who: "nina", do: "reply", words: REPLY, wordsRu: "Спасибо! Пришлёте её номер? Мой: +1 555 0134." },
    {
      who: "gina",
      do: "write",
      words: BACK,
      wordsRu: "Доктор Ли: +1 555 0187, по субботам с 10 до 14. Мой номер: +1 555 0162.",
      expect: [{ assert: "giver-reached-raiser", on: "nina", arg: BACK }],
    },
    { who: "nina", do: "thank", hand: "dentist", expect: [{ assert: "tx-builder-code" }] },
  ],
  checks: [
    { hand: "dentist", state: "thanked" },
    { received: "alex", amount: "2" },
    { received: "gina", amount: "18" },
  ],
});
