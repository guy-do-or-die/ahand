import { defineScenario } from "../engine/scenario";

/**
 * guarded-hand cut short for a pitch video: the raiser with the mod, one finder and one scammer,
 * the raiser's cards, the thanks, and the words open. No shaker, no witness without a contact, no
 * reply and no outcome pages: the video leaves time to explain aHand over it. The people and facts
 * are invented, as in guarded-hand.
 */
export default defineScenario({
  id: "mod-pitch",
  title: "A lost dog and an AI moderator, short: the owner sees every answer as a card, a scammer fails, words only after thanks",
  story:
    "Maya lost her dog Bruno, a ginger mixed-breed with a blue collar, in the park by the river in Belém, Lisbon, and offers $50 to whoever finds him. On the raise screen she switches on the mod, takes the checks it suggests, adds one of her own (gives a way to reach them) and sets a control question only the finder can answer: what is written on his tag. Tomás found Bruno and has him at home: he answers with a phone and the tag right. Rick, a scammer, wants the $50 first and gets the tag wrong. Maya sees both answers as cards: Tomás's meets the checks, Rick's failed the control question. She cannot read either: they are sealed to the mod. She says thanks for Tomás's, and only then reads his words.",
  titleRu: "Пропала собака, ответы читает модератор, коротко: хозяйка видит каждый ответ карточкой, мошенник не проходит, слова только после спасибо",
  storyRu:
    "Майя потеряла собаку Бруно, рыжую дворнягу в синем ошейнике, в парке у реки в Белене, в Лиссабоне, и обещает 50 долларов тому, кто его найдёт. На экране руки она включает модератора, берёт предложенные им проверки, добавляет свою (даёт способ связаться) и задаёт контрольный вопрос, на который ответит только нашедший: что написано на его жетоне. Томаш нашёл Бруно, пёс у него дома: он отвечает с телефоном и верно отвечает про жетон. Рик, мошенник, хочет сначала получить 50 долларов и ошибается с жетоном. Майя видит оба ответа карточками: ответ Томаша проходит проверки, ответ Рика не прошёл контрольный вопрос. Прочитать она не может ни один: они запечатаны модератору. Она говорит спасибо за ответ Томаша и только тогда читает его слова.",
  headline: "A lost dog and an AI moderator",
  pitch: "A lost dog, a $50 reward and a scammer. An AI moderator checks every answer, and the owner reads them only after she pays.",
  headlineRu: "Пропала собака, ответы читает модератор",
  pitchRu: "Пропала собака, награда 50 долларов и мошенник. Модератор проверяет каждый ответ, а хозяйка прочитает их, только когда заплатит.",
  covers: ["flow:raise", "flow:give", "flow:thank"],
  targets: ["stand"],
  tags: ["guarded", "mod", "pitch"],
  personas: {
    maya: { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    tomas: { name: "Tomás", role: "giver", wallet: { kind: "dev", account: 4 }, lens: false },
    rick: { name: "Rick", role: "giver", wallet: { kind: "dev", account: 5 }, lens: false },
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
      facts: [{ label: "What is written on his tag?", labelRu: "Что написано на его жетоне?", value: "Call Maya" }],
      reward: "50",
      as: "bruno",
      caption: "Maya lost her dog in Lisbon. She asks with an AI moderator: it suggests checks, she adds a control question only the finder can answer",
      captionRu: "Майя потеряла собаку в Лиссабоне. Она спрашивает с модератором: он предлагает проверки, она добавляет контрольный вопрос, на который ответит только нашедший",
    },
    { who: "tomas", do: "open", link: "bruno", caption: "Tomás, who found a ginger dog by the river, gets the link", captionRu: "Томаш, который нашёл рыжего пса у реки, получает ссылку" },
    {
      who: "tomas",
      do: "give",
      words: "I found Bruno by the river in Belém half an hour ago. He is safe at my home nearby: ginger, friendly, a blue collar. Call or text me on +351 900 000 000 and I will bring him to you.",
      wordsRu: "Я нашёл Бруно у реки в Белене полчаса назад. Он в безопасности, у меня дома неподалёку: рыжий, ласковый, в синем ошейнике. Позвоните или напишите мне: +351 900 000 000, я его привезу.",
      fields: { h1: "Call Maya" },
      payee: "wallet",
      caption: "Tomás has Bruno at home: he answers, and answers the control question right",
      captionRu: "Бруно у Томаша дома: он отвечает и верно отвечает на контрольный вопрос",
    },
    { who: "rick", do: "open", link: "bruno", caption: "Rick finds the link too", captionRu: "Рик тоже находит ссылку" },
    {
      who: "rick",
      do: "give",
      words: "I have your dog. Send the $50 first and I will bring him to you tonight.",
      wordsRu: "Ваша собака у меня. Сначала переведите 50 долларов, и вечером я её привезу.",
      fields: { h1: "Bruno" },
      payee: "wallet",
      caption: "Rick, a scammer, wants the money first and tries to guess what is on the tag",
      captionRu: "Рик, мошенник, хочет сначала денег и пытается угадать, что написано на жетоне",
    },
    { who: "maya", do: "asker-answers", hand: "bruno", count: 2, checked: 1 },
    { who: "maya", do: "asker-sealed", hand: "bruno" },
    { who: "maya", do: "say-thanks-guarded", hand: "bruno" },
    { who: "maya", do: "reveal", hand: "bruno", words: "I found Bruno", wordsRu: "Я нашёл Бруно" },
  ],
  checks: [
    { hand: "bruno", state: "thanked" },
    // The mod keeps its 1% through the link's first pass to its J_id: the helper gets the other 99%.
    { received: "tomas", amount: "49.5" },
    { received: "rick", amount: "0" },
  ],
});
