import type en from "./en";

// The Shake screen's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "shake.title": "Передать дальше",
  "shake.nav.label": "Разделы этого экрана",
  "shake.nav.none": "нет",
  "shake.nav.hand": "Рука",
  "shake.hand.label": "Рука, которую передаёшь",
  "shake.share.title": "Сколько оставишь себе?",
  "shake.slider": "Твоя доля",
  "shake.share.custom": "Другое",
  "shake.share": "{pct} — около {amount}, если за этот путь поблагодарят",
  "shake.shareNone": "0% — себе ничего, всё идёт дальше",
  "shake.shareMax": "Не больше {pct}: остальное автор обещал помощнику.",
  "shake.noReward": "У этой руки нет награды, так что и доли нет.",
  "shake.make": "Сделать мою ссылку",
  "shake.making": "Делаем твою ссылку здесь, в этой вкладке…",
  "shake.working": "Делаем твою ссылку",
  "shake.made": "Твоя ссылка готова",
  "shake.readBack.share": "Если автор поблагодарит кого-то дальше по этой ссылке, ты получишь {pct}.",
  "shake.readBack.none": "Эта ссылка не оставляет тебе доли: всё идёт дальше.",
  "shake.readBack.named": "Ты назван в пути этой ссылки. Доли она не оставляет: всё идёт дальше.",
  "shake.sendIt": "Отправь тем, кто может знать нужного человека или может помочь сам.",
  "shake.copyNow": "Скопируй ссылку сейчас: после обновления страницы её здесь не будет.",
  "shake.noLink": "Чтобы передать дальше, открой ссылку, которую тебе прислали.",
  "shake.toStart": "На главную",
  "shake.closed": "Эта рука закрыта. Передавать нечего.",
  "shake.expired": "Срок вышел. Передавать уже нечего.",
  "shake.waiting": "Ждём, пока отзовутся часы сети, — до этого ничего не делаем.",
  "shake.answer": "Это ответ, а не ссылка для передачи. Передай ответ обратно тем же путём.",
  "shake.cannot": "Дальше этот путь не пойдёт. Помочь всё ещё можно.",
  "shake.lens.terms": "Shake · payee {payee} · claimBps {claim} → nextClaimBps {next} · подписано ключом ссылки в этой вкладке",
  "shake.lens.read": "Прочитано из записанной ссылки · shakes {shakes} · форма {shape}",
};

export default ru;
