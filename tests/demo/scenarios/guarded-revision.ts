import { defineScenario } from "../engine/scenario";

/**
 * A Hand with a mod, from the helper's side: the mod shows the helper their own answer's card, and
 * the helper improves the answer once. The stand's stand-in model meets every check unless a step
 * names one in `stubNotMet`; with the real model (show.ts --real-model) its own reading stands. The
 * people and facts are invented, as in guarded.ts. The Hand has no control question: on a Hand
 * with one the mod shows no writer a card (docs/guard.md).
 */
export default defineScenario({
  id: "guarded-revision",
  title: "A hand with a mod: the helper sees which checks their own answer misses and improves it once",
  story:
    "Maya lost her dog Bruno in a park in Lisbon and raises a hand with a mod and checks, without a control question. Priya saw Bruno near the Belém Tower an hour ago and answers, but leaves no way to reach her. The mod shows Priya, and only Priya, her own answer's card: the check for a way to reach her is not met. She improves the answer once, with an email and an offer to show the exact spot. Her new answer takes the place of the first, in line by its new time, and meets more checks. Maya sees that two answers came and one card, the improved answer.",
  titleRu: "Рука с модератором: помощник видит, какие проверки не выполнены в его ответе, и один раз улучшает ответ",
  storyRu:
    "Майя потеряла собаку Бруно в парке в Лиссабоне и поднимает руку с модератором, с проверками, без контрольного вопроса. Прия видела Бруно у Белемской башни час назад и отвечает, но не оставляет способа связаться. Модератор показывает Прие, и только ей, карточку её ответа: проверка на способ связаться не выполнена. Она один раз улучшает ответ, добавив почту и предложив показать точное место. Новый ответ занимает место первого, в очереди по своему времени, и выполняет больше проверок. Майя видит, что пришло два ответа, и одну карточку: улучшенный ответ.",
  headline: "A helper improves her answer once",
  pitch: "A helper sees which checks her answer misses and improves it once. The owner still reads nothing before she pays.",
  headlineRu: "Помощница один раз улучшает ответ",
  pitchRu: "Помощница видит, каких проверок не хватает её ответу, и один раз его улучшает. Хозяйка по-прежнему ничего не читает до оплаты.",
  covers: ["flow:raise", "flow:give"],
  targets: ["stand"],
  tags: ["guarded", "mod", "revision"],
  personas: {
    maya: { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    priya: { name: "Priya", role: "giver", wallet: { kind: "dev", account: 3 }, lens: false },
  },
  steps: [
    {
      who: "maya",
      do: "raise-guarded",
      title: "Lost dog in Belém, Lisbon: Bruno, ginger, blue collar",
      titleRu: "Пропала собака в Белене, Лиссабон: Бруно, рыжий, синий ошейник",
      details: "Bruno ran off on Saturday evening in the park by the river in Belém. A ginger mixed-breed, medium size, with a blue collar. $50 to whoever finds him.",
      detailsRu: "Бруно убежал в субботу вечером в парке у реки в Белене. Рыжая дворняга среднего размера, в синем ошейнике. 50 долларов тому, кто его найдёт.",
      checks: ["Gives a way to reach them"],
      checksRu: ["Даёт способ связаться"],
      facts: [],
      reward: "50",
      as: "bruno",
    },
    { who: "priya", do: "open", link: "bruno", caption: "Priya sees the link", captionRu: "Прия видит ссылку" },
    {
      who: "priya",
      do: "give",
      words: "I saw Bruno about an hour ago, ginger with a blue collar, running along the river near the Belém Tower.",
      wordsRu: "Я видела Бруно около часа назад, рыжего, в синем ошейнике: он бежал вдоль реки у Белемской башни.",
      // The stand-in's suggestions are c1 to c3, Maya's own check c4: no way to reach Priya.
      stubNotMet: ["c4"],
      fields: {},
      payee: "wallet",
      caption: "Priya saw Bruno an hour ago, but leaves no way to reach her",
      captionRu: "Прия видела Бруно час назад, но не оставляет способа связаться",
    },
    { who: "priya", do: "own-card", notMet: ["c4"], improve: true, revised: false },
    {
      who: "priya",
      do: "improve",
      words: "I saw Bruno about an hour ago, ginger with a blue collar, running along the river near the Belém Tower. Write to me at priya@example.com, I can show you the exact spot.",
      wordsRu: "Я видела Бруно около часа назад, рыжего, в синем ошейнике: он бежал вдоль реки у Белемской башни. Напишите мне на priya@example.com, я покажу точное место.",
    },
    { who: "priya", do: "own-card", notMet: [], improve: false, revised: true },
    // Two answers came (the public count), and the raiser sees one card: the improved answer.
    { who: "maya", do: "asker-answers", hand: "bruno", count: 2, checked: 1 },
  ],
  checks: [{ hand: "bruno", state: "open" }],
});
