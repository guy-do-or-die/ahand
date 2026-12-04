import { defineScenario } from "../engine/scenario";

/** The flagship loop with three people: the raiser, one shaker who takes a margin, the giver. */
export default defineScenario({
  id: "first-thanks",
  title: "Raise, shake with a margin, give, thank",
  story:
    "Nina has just moved to a new city, a tooth hurts, and she needs a dentist who speaks English. She raises a hand with 20 test dollars and sends the link to Alex. Alex shakes it on with a 10% margin for himself and logs in to be paid. Gina opens Alex's link, answers with her wallet, and Nina thanks her: one transaction pays Gina and Alex.",
  titleRu: "Поднять руку, передать с долей, ответить, поблагодарить",
  storyRu:
    "Нина только что переехала в новый город, у неё болит зуб, и ей нужен стоматолог, который говорит по-английски. Она поднимает руку с наградой 20 тестовых долларов и отправляет ссылку Алексу. Алекс передаёт ссылку дальше, оставляет себе 10% и входит, чтобы их получить. Гина открывает ссылку Алекса и отвечает со своим кошельком, Нина благодарит её: одна транзакция платит и Гине, и Алексу.",
  covers: ["uc:chain", "uc:household", "flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand", "fork", "site"],
  tags: ["core-loop", "unlisted"],
  personas: {
    nina: { name: "Nina", role: "raiser", wallet: { kind: "dev", account: 1 } },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "dev", account: 2 } },
    gina: { name: "Gina", role: "giver", wallet: { kind: "dev", account: 4 } },
  },
  steps: [
    { do: "say", caption: "Three people, three phones. Nobody shares anything but a link.", captionRu: "Три человека, три телефона. Друг другу они передают только ссылку." },
    { who: "nina", do: "raise", title: "Who knows an English-speaking dentist who can see me this weekend?", details: "A tooth hurts since yesterday. Any part of town is fine.", titleRu: "Кто знает стоматолога, который говорит по-английски и примет на этих выходных?", detailsRu: "Зуб болит со вчерашнего дня. Район любой.", reward: "20", visibility: "unlisted", as: "dentist" },
    { who: "alex", do: "open", link: "dentist", from: "nina", caption: "Nina sends Alex the link in a messenger, and he opens it", captionRu: "Нина отправляет Алексу ссылку в мессенджере, он её открывает" },
    { who: "alex", do: "shake", marginBps: 1000, payee: "wallet", as: "dentist-via-alex" },
    { who: "gina", do: "open", link: "dentist-via-alex", from: "alex", caption: "Alex sends the link on to Gina, and she opens it: two hands on the route", captionRu: "Алекс пересылает ссылку Гине, она её открывает: на пути две руки" },
    { who: "gina", do: "give", words: "My dentist near the central station speaks English and works on Saturdays. I'll send you her number.", wordsRu: "Мой стоматолог у центрального вокзала говорит по-английски и работает по субботам. Пришлю её номер.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "dentist", expect: [{ assert: "tx-builder-code" }] },
  ],
  checks: [
    { hand: "dentist", state: "thanked" },
    { received: "alex", amount: "2" },
    { received: "gina", amount: "18" },
  ],
});
