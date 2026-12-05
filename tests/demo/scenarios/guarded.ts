import { defineScenario } from "../engine/scenario";

/**
 * A Hand with a mod on the stand: the answers go sealed to the mod, which
 * checks the security question by code and shows the asker only whether each answer passed; the
 * words open only after the thanks. The people and facts are tools/mod/hands/aigerim.json's,
 * all invented; the hidden values (the dog's name, the flat) are not in the question, and the
 * question gives no "if …, answer" order, which the mod's rule check refuses as an instruction.
 */
export default defineScenario({
  id: "guarded-hand",
  title: "A hand with a mod: the right person passes, an impostor does not, words only after thanks",
  story:
    "Anya looks for Aigerim, a neighbour she lost touch with. She raises a hand with a mod and a security question only Aigerim can answer (her dog's name, her flat). Alex passes the link on. Aigerim answers through Alex; Ruslan, an impostor, answers too. Anya sees two answers came and that only one passed, but cannot read either: they are sealed to the mod, and her own key opens nothing before she says thanks. She says thanks for the one that passed, and only then reads Aigerim's words, checked against the answer that was paid, and writes back to her.",
  titleRu: "Рука с модератором: тот самый человек проходит проверку, самозванец нет, слова только после спасибо",
  storyRu:
    "Аня ищет Айгерим, соседку, с которой потеряла связь. Она поднимает руку с модератором и контрольным вопросом, на который ответит только Айгерим: кличка её собаки и номер квартиры. Алекс передаёт ссылку дальше. Айгерим отвечает через Алекса, Руслан, самозванец, тоже отвечает. Аня видит, что пришло два ответа и проверку прошёл только один, но не может прочитать ни один: они запечатаны модератору, и её собственный ключ до спасибо ничего не открывает. Она говорит спасибо за ответ, который прошёл проверку, и только тогда читает слова Айгерим, сверенные с оплаченным ответом, и пишет ей.",
  covers: ["flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand"],
  tags: ["guarded", "mod"],
  personas: {
    anya: { name: "Anya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "none" }, lens: false },
    aigerim: { name: "Aigerim", role: "giver", wallet: { kind: "dev", account: 4 }, lens: false },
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
      question: "Looking for Aigerim, my neighbour at Abai Avenue 12 in Almaty, born 1998. We lost touch in 2015. Anyone who knows how to reach her, please write.",
      questionRu: "Ищу Айгерим, мою соседку с проспекта Абая 12 в Алматы, 1998 года рождения. Мы потерялись в 2015-м. Если это вы или вы знаете, как с ней связаться, ответьте здесь.",
      facts: ["pet_name=Baitik,Байтик,Baytik", "apartment_number=47,кв. 47,flat 47"],
      public: ["has_contact"],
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
      caption: "Aigerim answers, and answers the security question right",
      captionRu: "Айгерим отвечает и верно отвечает на контрольный вопрос",
    },
    { who: "ruslan", do: "open", link: "aigerim", caption: "Ruslan finds the link too", captionRu: "Руслан тоже находит ссылку" },
    {
      who: "ruslan",
      do: "give",
      words: "Hi! I am Aigerim, of course I remember you. Call me at +7 777 000 1111.",
      fields: { h1: "Rex", h2: "12" },
      payee: "wallet",
      caption: "Ruslan pretends to be Aigerim and guesses the security question",
      captionRu: "Руслан выдаёт себя за Айгерим и угадывает ответ на контрольный вопрос",
    },
    { who: "anya", do: "asker-answers", hand: "aigerim", count: 2 },
    { who: "anya", do: "asker-sealed", hand: "aigerim" },
    { who: "anya", do: "say-thanks-guarded", hand: "aigerim" },
    { who: "anya", do: "reveal", hand: "aigerim", words: "It's me, Aigerim." },
    { who: "anya", do: "write-helper", hand: "aigerim", words: "Aigerim, it's Anya from the third floor! I'll call you tonight." },
    { who: "aigerim", do: "answer-outcome", thanked: true },
    { who: "ruslan", do: "answer-outcome", thanked: false },
  ],
  checks: [
    { hand: "aigerim", state: "thanked" },
    { received: "aigerim", amount: "5" },
    { received: "ruslan", amount: "0" },
  ],
});
