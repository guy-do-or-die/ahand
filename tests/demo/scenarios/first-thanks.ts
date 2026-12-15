import { defineScenario } from "../engine/scenario";

/** The flagship loop with three people: the raiser, one shaker who takes a margin, the giver. */
export default defineScenario({
  id: "first-thanks",
  title: "Raise, shake with a margin, give, thank",
  story:
    "Nina has just moved to a new city, a tooth hurts, and she needs a dentist who speaks English. She raises a hand with 20 test dollars and sends the link to Alex. Alex has no wallet; he shakes it on with a 10% margin for himself, paid to an address he pastes. Gina opens Alex's link, answers with her wallet, and Nina thanks her: one transaction pays Gina and Alex.",
  titleRu: "Поднять руку, передать с долей, ответить, поблагодарить",
  storyRu:
    "Нина только что переехала в новый город, у неё болит зуб, и ей нужен стоматолог, который говорит по-английски. Она поднимает руку с наградой 20 тестовых долларов и отправляет ссылку Алексу. У Алекса нет кошелька: он передаёт ссылку дальше и оставляет себе 10% на адрес, который вставляет. Гина открывает ссылку Алекса и отвечает со своим кошельком, Нина благодарит её: одна транзакция платит и Гине, и Алексу.",
  covers: ["uc:chain", "uc:household", "uc:walletless-shake", "flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand", "fork", "site"],
  tags: ["core-loop", "unlisted", "walletless-shake"],
  personas: {
    nina: { name: "Nina", role: "raiser", wallet: { kind: "dev", account: 1 } },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "none" } },
    gina: { name: "Gina", role: "giver", wallet: { kind: "dev", account: 4 } },
  },
  steps: [
    { do: "say", caption: "Three people, three phones. Nobody shares anything but a link.", captionRu: "Три человека, три телефона. Друг другу они передают только ссылку." },
    { who: "nina", do: "raise", title: "Who knows an English-speaking dentist who can see me this weekend?", details: "A tooth hurts since yesterday. Any part of town is fine.", titleRu: "Кто знает стоматолога, который говорит по-английски и примет на этих выходных?", detailsRu: "Зуб болит со вчерашнего дня. Район любой.", reward: "20", visibility: "unlisted", as: "dentist" },
    { who: "alex", do: "open", link: "dentist", caption: "Alex opens the link Nina sent him", captionRu: "Алекс открывает ссылку, которую прислала Нина" },
    { who: "alex", do: "shake", marginBps: 1000, payee: "fresh-address", as: "dentist-via-alex" },
    { who: "gina", do: "open", link: "dentist-via-alex", caption: "Gina opens the link Alex shook on: two hands on the route", captionRu: "Гина открывает ссылку от Алекса: на пути две руки" },
    { who: "gina", do: "give", words: "My dentist near the central station speaks English and works on Saturdays. I'll send you her number.", wordsRu: "Мой стоматолог у центрального вокзала говорит по-английски и работает по субботам. Пришлю её номер.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "dentist", expect: [{ assert: "tx-builder-code" }] },
  ],
  checks: [
    { hand: "dentist", state: "thanked" },
    { received: "alex", amount: "2" },
    { received: "gina", amount: "18" },
  ],
});
