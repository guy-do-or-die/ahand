import { defineScenario } from "../engine/scenario";

/** The flagship loop with three people: the raiser, one shaker who takes a margin, the giver. */
export default defineScenario({
  id: "first-thanks",
  title: "Raise, shake with a margin, give, thank",
  story:
    "Nina needs a ladder. She raises a hand with 20 test dollars and sends the link to Alex. Alex has no wallet; he shakes it on with a 10% margin for himself, paid to an address he pastes. Gina opens Alex's link, answers with her wallet, and Nina thanks her: one transaction pays Gina and Alex.",
  titleRu: "Поднять руку, передать с долей, ответить, поблагодарить",
  storyRu:
    "Нине нужна лестница. Она поднимает руку с наградой 20 тестовых долларов и отправляет ссылку Алексу. У Алекса нет кошелька: он передаёт ссылку дальше и оставляет себе 10% на адрес, который вставляет. Гина открывает ссылку Алекса и отвечает со своим кошельком, Нина благодарит её: одна транзакция платит и Гине, и Алексу.",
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
    { who: "nina", do: "raise", title: "Who can lend a ladder in Batumi this weekend?", details: "Three metres is enough. I can pick it up.", titleRu: "Кто одолжит лестницу в Батуми на выходные?", detailsRu: "Хватит трёх метров. Заберу сама.", reward: "20", visibility: "unlisted", as: "ladder" },
    { who: "alex", do: "open", link: "ladder", caption: "Alex opens the link Nina sent him", captionRu: "Алекс открывает ссылку, которую прислала Нина" },
    { who: "alex", do: "shake", marginBps: 1000, payee: "fresh-address", as: "ladder-via-alex" },
    { who: "gina", do: "open", link: "ladder-via-alex", caption: "Gina opens the link Alex shook on: two hands on the route", captionRu: "Гина открывает ссылку от Алекса: на пути две руки" },
    { who: "gina", do: "give", words: "I have a three-metre ladder near the boulevard; text me and I'll bring it.", wordsRu: "У меня есть трёхметровая лестница у бульвара, напишите, и я принесу.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "ladder", expect: [{ assert: "tx-builder-code" }] },
  ],
  checks: [
    { hand: "ladder", state: "thanked" },
    { received: "alex", amount: "2" },
    { received: "gina", amount: "18" },
  ],
});
