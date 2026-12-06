import { defineScenario } from "../engine/scenario";

/**
 * A Hand with a mod on the stand, raised on /raise with its Mod piece on: the answers go sealed to
 * the mod, which compares the control question by code and runs the raiser's checks on every
 * answer (the stand's stand-in model meets every check unless an answer marks one "(no cN)"), and
 * shows the raiser only which checks each answer meets; the words open only after the thanks. The
 * people and facts are invented; the hidden values (the dog's name, the flat) are not in the
 * request or the checks, and the control questions ask what Anya already knows.
 */
export default defineScenario({
  id: "guarded-hand",
  title: "A hand with a mod: the raiser sees which checks each answer meets, an impostor fails, words only after thanks",
  story:
    "Anya looks for Aigerim, a neighbour she lost touch with. On the raise screen she switches on the mod, takes the checks it suggests and adds one of her own, and sets a control question only Aigerim can answer (her dog's name, her flat). Alex passes the link on. Aigerim answers through Alex. Her sister Dana answers too, honestly, but without a way to reach her. Ruslan, an impostor, guesses the control question wrong. Anya sees three answers came: Aigerim's meets every check, Dana's all but one, Ruslan's did not pass. She cannot read any of them: they are sealed to the mod. She says thanks for Aigerim's, and only then reads her words, checked against the answer that was paid, and writes back to her.",
  titleRu: "Рука с модератором: поднявший руку видит, какие проверки выполнены в каждом ответе, самозванец не проходит, слова только после спасибо",
  storyRu:
    "Аня ищет Айгерим, соседку, с которой потеряла связь. На экране руки она включает модератора, берёт предложенные им проверки, добавляет свою и задаёт контрольный вопрос, на который ответит только Айгерим: кличка её собаки и номер квартиры. Алекс передаёт ссылку дальше. Айгерим отвечает через Алекса. Её сестра Дана тоже отвечает, честно, но без способа связаться. Руслан, самозванец, ошибается с контрольным вопросом. Аня видит, что пришло три ответа: в ответе Айгерим выполнены все проверки, в ответе Даны все, кроме одной, ответ Руслана не прошёл. Прочитать она не может ни один: они запечатаны модератору. Она говорит спасибо за ответ Айгерим и только тогда читает её слова, сверенные с оплаченным ответом, и пишет ей.",
  covers: ["flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand"],
  tags: ["guarded", "mod"],
  personas: {
    anya: { name: "Anya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "none" }, lens: false },
    aigerim: { name: "Aigerim", role: "giver", wallet: { kind: "dev", account: 4 }, lens: false },
    dana: { name: "Dana", role: "giver", wallet: { kind: "dev", account: 3 }, lens: false },
    ruslan: { name: "Ruslan", role: "giver", wallet: { kind: "dev", account: 5 }, lens: false },
  },
  steps: [
    {
      do: "say",
      caption: "Anya looks for her old neighbour. A mod will read the answers so that nobody, Anya included, reads one for free.",
      captionRu: "Аня ищет старую соседку. Ответы прочитает модератор: так никто, и сама Аня тоже, не прочитает ответ бесплатно.",
    },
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
      facts: [
        { label: "What was her dog called?", labelRu: "Как звали её собаку?", kind: "name", value: "Baitik" },
        { label: "What was her flat number?", labelRu: "Какой был номер её квартиры?", kind: "number", value: "47" },
      ],
      autoAward: true,
      reward: "5",
      as: "aigerim",
    },
    { who: "alex", do: "open", link: "aigerim", caption: "Alex opens the link Anya sent him", captionRu: "Алекс открывает ссылку, которую прислала Аня" },
    { who: "alex", do: "shake", as: "aigerim-via-alex" },
    { who: "aigerim", do: "open", link: "aigerim-via-alex", caption: "Aigerim gets the link from Alex", captionRu: "Айгерим получает ссылку от Алекса" },
    {
      who: "aigerim",
      do: "give",
      words: "It's me, Aigerim. I live in Astana now. Write to me on +7 701 555 0142, I would love to hear from you.",
      fields: { h1: "Baitik", h2: "47" },
      payee: "wallet",
      caption: "Aigerim answers, and answers the control question right",
      captionRu: "Айгерим отвечает и верно отвечает на контрольный вопрос",
    },
    { who: "aigerim", do: "own-card", notMet: [], improve: false },
    { who: "dana", do: "open", link: "aigerim", caption: "Dana, Aigerim's sister, sees the link too", captionRu: "Дана, сестра Айгерим, тоже видит ссылку" },
    {
      who: "dana",
      do: "give",
      // The stand's stand-in model marks a check not met only where the answer says "(no cN)".
      words: "I'm her sister Dana. Aigerim moved away, and I don't have her new number. (no c4)",
      fields: { h1: "Baitik", h2: "47" },
      payee: "wallet",
      caption: "Dana answers honestly and knows the control question, but has no way to reach Aigerim",
      captionRu: "Дана отвечает честно и знает ответ на контрольный вопрос, но связаться с Айгерим не может",
    },
    // Only Dana sees her answer's card: the check she does not meet, and one chance to improve it.
    { who: "dana", do: "own-card", notMet: ["c4"], improve: true },
    { who: "ruslan", do: "open", link: "aigerim", caption: "Ruslan finds the link too", captionRu: "Руслан тоже находит ссылку" },
    {
      who: "ruslan",
      do: "give",
      words: "Hi! I am Aigerim, of course I remember you. Call me at +7 777 000 1111.",
      fields: { h1: "Rex", h2: "12" },
      payee: "wallet",
      caption: "Ruslan pretends to be Aigerim and guesses the control question",
      captionRu: "Руслан выдаёт себя за Айгерим и угадывает ответ на контрольный вопрос",
    },
    { who: "anya", do: "asker-answers", hand: "aigerim", count: 3, checked: 2 },
    { who: "anya", do: "asker-sealed", hand: "aigerim" },
    { who: "anya", do: "say-thanks-guarded", hand: "aigerim" },
    { who: "anya", do: "reveal", hand: "aigerim", words: "It's me, Aigerim." },
    { who: "anya", do: "write-helper", hand: "aigerim", words: "Aigerim, it's Anya from the third floor! I'll call you tonight." },
    { who: "aigerim", do: "answer-outcome", thanked: true },
    { who: "dana", do: "answer-outcome", thanked: false },
    { who: "ruslan", do: "answer-outcome", thanked: false },
  ],
  checks: [
    { hand: "aigerim", state: "thanked" },
    // The mod keeps its 1% through the link's first pass to its J_id: the helper gets the other 99%.
    { received: "aigerim", amount: "4.95" },
    { received: "dana", amount: "0" },
    { received: "ruslan", amount: "0" },
  ],
});
