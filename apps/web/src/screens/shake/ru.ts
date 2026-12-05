import type en from "./en";

// The Shake screen's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "shake.title": "Передать дальше",
  "shake.nav.label": "Разделы этого экрана",
  "shake.nav.none": "нет",
  "shake.nav.hand": "Рука",
  "shake.hand.label": "Рука, которую передаёте",
  "shake.margin.title": "Сколько оставите себе?",
  "shake.slider": "Ваша доля",
  "shake.margin.custom": "Другое",
  "shake.margin": "{pct} — около {amount}, если за этот путь поблагодарят",
  "shake.marginNone": "0% — себе ничего, всё идёт дальше",
  "shake.marginMax": "Не больше {pct}: остальное поднявший руку обещал помощнику.",
  "shake.noReward": "У этой руки нет награды, так что и доли нет.",
  "shake.make": "Сделать мою ссылку",
  "shake.making": "Делаем вашу ссылку здесь, в этой вкладке…",
  "shake.working": "Делаем вашу ссылку",
  "shake.made": "Ваша ссылка готова",
  "shake.readBack.margin": "Если поднявший руку поблагодарит кого-то дальше по этой ссылке, вы получите {pct}.",
  "shake.readBack.none": "Эта ссылка не оставляет вам доли: всё идёт дальше.",
  "shake.readBack.named": "Вы названы в пути этой ссылки. Доли она не оставляет: всё идёт дальше.",
  "shake.sendIt": "Отправьте тем, кто может знать нужного человека или может помочь сам.",
  "shake.copyNow": "Скопируйте ссылку сейчас: после обновления страницы её здесь не будет.",
  "shake.noLink": "Чтобы передать дальше, откройте ссылку, которую вам прислали.",
  "shake.toStart": "На главную",
  "shake.closed": "Эта рука закрыта. Передавать нечего.",
  "shake.expired": "Срок вышел. Передавать уже нечего.",
  "shake.waiting": "Ждём, пока отзовутся часы сети, — до этого ничего не делаем.",
  "shake.answer": "Это ответ, а не ссылка для передачи. Передайте ответ обратно тем же путём.",
  "shake.cannot": "Дальше этот путь не пойдёт. Помочь всё ещё можно.",
  "shake.lens.terms": "Shake · payee {payee} · claimBps {claim} → nextClaimBps {next} · подписано ключом ссылки в этой вкладке",
  "shake.lens.read": "Прочитано из записанной ссылки · shakes {shakes} · форма {shape}",
};

export default ru;
