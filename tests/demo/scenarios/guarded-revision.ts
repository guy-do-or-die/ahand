import { defineScenario } from "../engine/scenario";

/**
 * A Hand with a mod, from the helper's side: the mod shows the helper their own answer's card, and
 * the helper improves the answer once. The stand's stand-in model meets every check unless an answer
 * marks one "(no cN)". The people and facts are invented, as in guarded.ts. The Hand has no control
 * question: on a Hand with one the mod shows no writer a card (docs/guard.md).
 */
export default defineScenario({
  id: "guarded-revision",
  title: "A hand with a mod: the helper sees which checks their own answer misses and improves it once",
  story:
    "Anya looks for Aigerim and raises a hand with a mod and checks, without a control question. Dana, Aigerim's sister, answers honestly but leaves no way to reach anyone. The mod shows Dana, and only Dana, her own answer's card: one check is not met. She improves the answer once, with a way to reach her. Her new answer takes the place of the first, in line by its new time, and meets every check. Anya sees that two answers came and one card, the improved answer.",
  titleRu: "Рука с модератором: помощник видит, какие проверки не выполнены в его ответе, и один раз улучшает ответ",
  storyRu:
    "Аня ищет Айгерим и поднимает руку с модератором, с проверками, без контрольного вопроса. Дана, сестра Айгерим, отвечает честно, но не оставляет способа связаться. Модератор показывает Дане, и только ей, карточку её ответа: одна проверка не выполнена. Она один раз улучшает ответ, добавив способ связаться с ней. Новый ответ занимает место первого, в очереди по своему времени, и в нём выполнены все проверки. Аня видит, что пришло два ответа, и одну карточку: улучшенный ответ.",
  covers: ["flow:raise", "flow:give"],
  targets: ["stand"],
  tags: ["guarded", "mod", "revision"],
  personas: {
    anya: { name: "Anya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    dana: { name: "Dana", role: "giver", wallet: { kind: "dev", account: 3 }, lens: false },
  },
  steps: [
    {
      who: "anya",
      do: "raise-guarded",
      title: "Looking for Aigerim, my neighbour at Abai Avenue 12 in Almaty",
      titleRu: "Ищу Айгерим, мою соседку с проспекта Абая 12 в Алматы",
      details: "Born 1998. We lost touch in 2015. If you know how to reach her, please write.",
      detailsRu: "1998 года рождения. Мы потерялись в 2015-м. Если вы знаете, как с ней связаться, напишите.",
      suggest: true,
      checks: ["Says how to reach her or someone close to her"],
      checksRu: ["Говорит, как связаться с ней или с кем-то из её близких"],
      contact: true,
      facts: [],
      autoAward: false,
      reward: "5",
      as: "aigerim",
    },
    { who: "dana", do: "open", link: "aigerim", caption: "Dana, Aigerim's sister, sees the link", captionRu: "Дана, сестра Айгерим, видит ссылку" },
    {
      who: "dana",
      do: "give",
      // The stand's stand-in model marks a check not met only where the answer says "(no cN)".
      words: "I'm her sister Dana. Aigerim moved away. (no c4)",
      fields: {},
      payee: "wallet",
      caption: "Dana answers honestly, but leaves no way to reach anyone",
      captionRu: "Дана отвечает честно, но не оставляет способа связаться",
    },
    { who: "dana", do: "own-card", notMet: ["c4"], improve: true, revised: false },
    { who: "dana", do: "improve", words: "I'm her sister Dana. Aigerim moved away. Write to me at dana.k@example.com and I will pass it on." },
    { who: "dana", do: "own-card", notMet: [], improve: false, revised: true },
    // Two answers came (the public count), and the raiser sees one card: the improved answer.
    { who: "anya", do: "asker-answers", hand: "aigerim", count: 2, checked: 1 },
  ],
  checks: [{ hand: "aigerim", state: "open" }],
});
