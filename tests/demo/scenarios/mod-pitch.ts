import { LANG } from "../engine/lang";
import { defineScenario } from "../engine/scenario";

const NOTE = "Thank you, Tomás! I am calling you now.";
const NOTE_RU = "Спасибо, Томаш! Звоню вам прямо сейчас.";

/**
 * guarded-hand cut short for a pitch video: the raiser logs in by email (Privy) and raises with the
 * mod, a shaker passes the link on and keeps a share, one finder and one scammer, the raiser's
 * cards, the thanks, the words open, and she writes back to the finder, who sees it. No witness
 * without a contact and no outcome pages: the video leaves time to explain aHand over it. The stand logs in through Privy here
 * (show passes --privy-port). The people and facts are invented, as in guarded-hand.
 */
export default defineScenario({
  id: "mod-pitch",
  title: "A lost dog and an AI moderator, short: the owner sees every answer as a card, a scammer fails, words only after thanks",
  story:
    "Maya lost her dog Bruno, a ginger mixed-breed with a blue collar, in the park by the river in Belém, Lisbon, and offers $50 to whoever finds him. She has no crypto app: she logs in with her email, and Privy makes her a wallet. On the raise screen she switches on the mod, takes the checks it suggests, adds one of her own (gives a way to reach them) and sets a control question only the finder can answer: what is written on his tag. Alex, her neighbour, passes the link on and keeps 10% of the reward if it leads to the finder. Tomás found Bruno and has him at home: he answers through Alex, with a phone and the tag right. Rick, a scammer, wants the $50 first and gets the tag wrong. Maya sees both answers as cards: Tomás's meets the checks, Rick's failed the control question. She cannot read either: they are sealed to the mod. She says thanks for Tomás's, Alex gets his share, and only then she reads Tomás's words. She writes back that she is calling him, and Tomás sees it.",
  titleRu: "Пропала собака, ответы читает модератор, коротко: хозяйка видит каждый ответ карточкой, мошенник не проходит, слова только после спасибо",
  storyRu:
    "Майя потеряла собаку Бруно, рыжую дворнягу в синем ошейнике, в парке у реки в Белене, в Лиссабоне, и обещает 50 долларов тому, кто его найдёт. Криптокошелька у неё нет: она входит по почте, и Privy делает ей кошелёк. На экране руки она включает модератора, берёт предложенные им проверки, добавляет свою (даёт способ связаться) и задаёт контрольный вопрос, на который ответит только нашедший: что написано на его жетоне. Алекс, её сосед, передаёт ссылку дальше и оставляет себе 10% награды, если она приведёт к нашедшему. Томаш нашёл Бруно, пёс у него дома: он отвечает через Алекса, с телефоном и верно отвечает про жетон. Рик, мошенник, хочет сначала получить 50 долларов и ошибается с жетоном. Майя видит оба ответа карточками: ответ Томаша проходит проверки, ответ Рика не прошёл контрольный вопрос. Прочитать она не может ни один: они запечатаны модератору. Она говорит спасибо за ответ Томаша, Алекс получает свою долю, и только тогда Майя читает слова Томаша. Она пишет ему, что уже звонит, и Томаш это видит.",
  headline: "A lost dog and an AI moderator",
  pitch: "A lost dog, a $50 reward and a scammer. An AI moderator checks every answer, and the owner reads them only after she pays.",
  headlineRu: "Пропала собака, ответы читает модератор",
  pitchRu: "Пропала собака, награда 50 долларов и мошенник. Модератор проверяет каждый ответ, а хозяйка прочитает их, только когда заплатит.",
  covers: ["flow:raise", "flow:shake", "flow:give", "flow:thank", "uc:smart-wallets"],
  targets: ["stand"],
  tags: ["guarded", "mod", "pitch", "privy", "email"],
  personas: {
    maya: { name: "Maya", role: "raiser", wallet: { kind: "privy-test", account: 1 }, lens: false },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "dev", account: 2 }, lens: false },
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
      caption: "Maya lost her dog in Lisbon. No crypto app: she logs in with her email and gets a wallet. She asks with an AI moderator and adds a control question only the finder can answer",
      captionRu: "Майя потеряла собаку в Лиссабоне. Криптокошелька нет: она входит по почте и получает кошелёк. Она спрашивает с модератором и добавляет контрольный вопрос, на который ответит только нашедший",
    },
    { who: "alex", do: "open", link: "bruno", caption: "Alex, Maya's neighbour, opens the link she sent him", captionRu: "Алекс, сосед Майи, открывает ссылку, которую она ему прислала" },
    {
      who: "alex",
      do: "shake",
      marginBps: 1000,
      payee: "wallet",
      as: "bruno-via-alex",
      caption: "Alex passes it on and keeps 10% if his link leads to the finder",
      captionRu: "Алекс передаёт ссылку дальше и оставит себе 10%, если она приведёт к нашедшему",
    },
    { who: "tomas", do: "open", link: "bruno-via-alex", caption: "Tomás, who found a ginger dog by the river, gets the link from Alex", captionRu: "Томаш, который нашёл рыжего пса у реки, получает ссылку от Алекса" },
    {
      who: "tomas",
      do: "give",
      words: "I found Bruno by the river in Belém half an hour ago. He is safe at my home nearby: ginger, friendly, a blue collar. Call or text me on +351 900 000 000 and I will bring him to you.",
      wordsRu: "Я нашёл Бруно у реки в Белене полчаса назад. Он в безопасности, у меня дома неподалёку: рыжий, ласковый, в синем ошейнике. Позвоните или напишите мне: +351 900 000 000, я его привезу.",
      fields: { h1: "Call Maya" },
      payee: { fresh: "tomas-pay" },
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
      payee: { fresh: "rick-pay" },
      caption: "Rick, a scammer, wants the money first and tries to guess what is on the tag",
      captionRu: "Рик, мошенник, хочет сначала денег и пытается угадать, что написано на жетоне",
    },
    { who: "maya", do: "asker-answers", hand: "bruno", count: 2, checked: 1 },
    { who: "maya", do: "asker-sealed", hand: "bruno" },
    { who: "maya", do: "say-thanks-guarded", hand: "bruno" },
    { who: "maya", do: "reveal", hand: "bruno", words: "I found Bruno", wordsRu: "Я нашёл Бруно" },
    { who: "maya", do: "write-helper", hand: "bruno", words: NOTE, wordsRu: NOTE_RU },
    {
      who: "tomas",
      do: "look",
      reply: LANG === "ru" ? NOTE_RU : NOTE,
      caption: "Tomás sees Maya's thanks and her note",
      captionRu: "Томаш видит спасибо Майи и её сообщение",
      expect: [{ assert: "reply-reached-giver", arg: LANG === "ru" ? NOTE_RU : NOTE }],
    },
  ],
  checks: [
    { hand: "bruno", state: "thanked" },
    // The mod keeps its 1% through the link's first pass to its J_id, Alex his 10%: the helper gets the rest.
    { received: "alex", amount: "5" },
    { received: "@tomas-pay", amount: "44.5" },
    { received: "@rick-pay", amount: "0" },
  ],
});
