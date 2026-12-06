import { defineScenario } from "../engine/scenario";

/**
 * A Hand with a mod on the stand, raised on /raise with its Mod piece on: the answers go sealed to
 * the mod, which compares the control question by code and runs the raiser's checks on every
 * answer, and shows the raiser only which checks each answer meets; the words open only after the
 * thanks. The stand's stand-in model meets every check unless a step names one in `stubNotMet`;
 * with the real model (show.ts --real-model) its own reading stands. The people and facts are
 * invented; the hidden value (what the dog's tag says) is not in the request or the checks, and
 * the control question asks what Maya already knows.
 */
export default defineScenario({
  id: "guarded-hand",
  title: "A hand with a mod: a lost dog, the owner sees which checks each answer meets, a scammer fails, words only after thanks",
  story:
    "Maya lost her dog Bruno, a ginger mixed-breed with a blue collar, in the park by the river in Belém, Lisbon, on Saturday evening, and offers $50 to whoever finds him. On the raise screen she switches on the mod, takes the checks it suggests, adds one of her own (gives a way to reach them) and sets a control question only the finder can answer: what is written on his tag. Alex passes the link on. Tomás found Bruno half an hour ago and has him at home: he answers through Alex, with a phone and the tag right. Priya saw Bruno an hour ago by the river and read his tag before he pulled free: she answers, but leaves no way to reach her. Rick, a scammer, wants the $50 first and gets the tag wrong. Maya sees three answers came, and two passed the control question and were checked: she sees which checks each meets, and that Priya's gives no way to reach her. She cannot read any of them: they are sealed to the mod. She says thanks for Tomás's, and only then reads his words, checked against the answer that was paid, and writes back to him.",
  titleRu: "Рука с модератором: пропала собака, хозяйка видит, какие проверки выполнены в каждом ответе, мошенник не проходит, слова только после спасибо",
  storyRu:
    "Майя потеряла собаку Бруно, рыжую дворнягу в синем ошейнике, в субботу вечером в парке у реки в Белене, в Лиссабоне, и обещает 50 долларов тому, кто его найдёт. На экране руки она включает модератора, берёт предложенные им проверки, добавляет свою (даёт способ связаться) и задаёт контрольный вопрос, на который ответит только нашедший: что написано на его жетоне. Алекс передаёт ссылку дальше. Томаш нашёл Бруно полчаса назад, пёс у него дома: он отвечает через Алекса, с телефоном и верно отвечает про жетон. Прия видела Бруно час назад у реки и успела прочитать жетон, пока он не вырвался: она отвечает, но способа связаться не оставляет. Рик, мошенник, хочет сначала получить 50 долларов и ошибается с жетоном. Майя видит, что пришло три ответа и два прошли контрольный вопрос и были проверены: она видит, какие проверки выполнены в каждом, и что в ответе Прии нет способа связаться. Прочитать она не может ни один: они запечатаны модератору. Она говорит спасибо за ответ Томаша и только тогда читает его слова, сверенные с оплаченным ответом, и пишет ему.",
  headline: "A lost dog and an AI moderator",
  pitch: "A lost dog, a $50 reward and a scammer. An AI moderator checks every answer, and the owner reads them only after she pays.",
  headlineRu: "Пропала собака, ответы читает модератор",
  pitchRu: "Пропала собака, награда 50 долларов и мошенник. Модератор проверяет каждый ответ, а хозяйка прочитает их, только когда заплатит.",
  covers: ["flow:raise", "flow:shake", "flow:give", "flow:thank"],
  targets: ["stand"],
  tags: ["guarded", "mod"],
  personas: {
    maya: { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 }, lens: false },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "none" }, lens: false },
    tomas: { name: "Tomás", role: "giver", wallet: { kind: "dev", account: 4 }, lens: false },
    priya: { name: "Priya", role: "giver", wallet: { kind: "dev", account: 3 }, lens: false },
    rick: { name: "Rick", role: "giver", wallet: { kind: "dev", account: 5 }, lens: false },
  },
  steps: [
    {
      do: "say",
      caption: "Maya lost her dog in a big park in Lisbon. An AI moderator will read the answers so that nobody, Maya included, reads one for free.",
      captionRu: "Майя потеряла собаку в большом парке в Лиссабоне. Ответы прочитает модератор: так никто, и сама Майя тоже, не прочитает ответ бесплатно.",
    },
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
    },
    { who: "alex", do: "open", link: "bruno", caption: "Alex, Maya's neighbour, opens the link she sent him", captionRu: "Алекс, сосед Майи, открывает ссылку, которую она ему прислала" },
    { who: "alex", do: "shake", as: "bruno-via-alex" },
    { who: "tomas", do: "open", link: "bruno-via-alex", caption: "Tomás gets the link from Alex", captionRu: "Томаш получает ссылку от Алекса" },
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
    // A Hand with a control question shows no helper a card: it would tell a guesser whether the guess was right.
    { who: "tomas", do: "no-own-card" },
    { who: "priya", do: "open", link: "bruno", caption: "Priya sees the link too", captionRu: "Прия тоже видит ссылку" },
    {
      who: "priya",
      do: "give",
      words: "I saw him about an hour ago by the river near the Belém Tower. I held his blue collar for a moment and read the tag, but he pulled free and ran towards the bridge.",
      wordsRu: "Я видела его около часа назад у реки возле Белемской башни. На секунду взяла его за синий ошейник и прочитала жетон, но он вырвался и убежал в сторону моста.",
      // The stand-in's suggestions are c1 to c3, Maya's own check c4: no way to reach Priya.
      stubNotMet: ["c4"],
      fields: { h1: "Call Maya" },
      payee: "wallet",
      caption: "Priya saw Bruno an hour ago and read his tag, but leaves no way to reach her",
      captionRu: "Прия видела Бруно час назад и прочитала жетон, но способа связаться не оставляет",
    },
    { who: "priya", do: "no-own-card" },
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
    { who: "maya", do: "asker-answers", hand: "bruno", count: 3, checked: 2 },
    { who: "maya", do: "asker-sealed", hand: "bruno" },
    { who: "maya", do: "say-thanks-guarded", hand: "bruno" },
    { who: "maya", do: "reveal", hand: "bruno", words: "I found Bruno", wordsRu: "Я нашёл Бруно" },
    {
      who: "maya",
      do: "write-helper",
      hand: "bruno",
      words: "Thank you, Tomás! I am calling you now.",
      wordsRu: "Спасибо, Томаш! Звоню вам прямо сейчас.",
      // Once the words open, the page offers a tip to the paid answer, as a closed answer in My hands does.
      expect: [{ see: "guarded.tip" }],
    },
    { who: "tomas", do: "answer-outcome", thanked: true },
    { who: "priya", do: "answer-outcome", thanked: false },
    { who: "rick", do: "answer-outcome", thanked: false },
  ],
  checks: [
    { hand: "bruno", state: "thanked" },
    // The mod keeps its 1% through the link's first pass to its J_id: the helper gets the other 99%.
    { received: "tomas", amount: "49.5" },
    { received: "priya", amount: "0" },
    { received: "rick", amount: "0" },
  ],
});
