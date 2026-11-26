import type en from "./en";

// The pass screen's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "pass.title": "Передать дальше",
  "pass.nav.label": "Разделы этого экрана",
  "pass.nav.none": "нет",
  "pass.nav.hand": "Рука",
  "pass.hand.label": "Рука, которую передаёшь",
  "pass.share.title": "Сколько оставишь себе?",
  "pass.slider": "Твоя доля",
  "pass.share": "{pct} — около {amount}, если за этот путь поблагодарят",
  "pass.shareNone": "0% — себе ничего, всё идёт дальше",
  "pass.shareMax": "Не больше {pct}: остальное автор обещал помощнику.",
  "pass.noReward": "У этой руки нет награды, так что и доли нет.",
  "pass.make": "Сделать мою ссылку",
  "pass.making": "Делаем твою ссылку здесь, в этой вкладке…",
  "pass.working": "Делаем твою ссылку",
  "pass.made": "Твоя ссылка готова",
  "pass.readBack.share": "Эта ссылка платит {payee} {pct}, если за её путь поблагодарят.",
  "pass.readBack.calm": "Ты получишь {pct}, если спросивший поблагодарит кого-то дальше по этой ссылке.",
  "pass.readBack.none": "Эта ссылка не оставляет тебе доли: всё идёт дальше.",
  "pass.readBack.named": "Эта ссылка называет {payee} в своём пути и не оставляет доли: всё идёт дальше.",
  "pass.readBack.named.calm": "Ты назван в пути этой ссылки. Доли она не оставляет: всё идёт дальше.",
  "pass.sendIt": "Отправь тем, кто может знать нужного человека. Передать дальше — бесплатно.",
  "pass.oldLink": "Тот, кто прислал тебе ссылку, может передать её и другим — это нормально.",
  "pass.toHand": "Посмотреть, что увидят они",
  "pass.noLink": "Чтобы передать дальше, открой ссылку, которую тебе прислали.",
  "pass.toStart": "На главную",
  "pass.closed": "Эта рука закрыта. Передавать нечего.",
  "pass.timeUp": "Срок вышел. Передавать уже нечего.",
  "pass.waiting": "Ждём, пока отзовутся часы сети, — до этого ничего не делаем.",
  "pass.answer": "Это ответ, а не ссылка для передачи. Передай ответ обратно тем же путём.",
  "pass.cannot": "Дальше этот путь не пойдёт. Помочь всё ещё можно.",
  "pass.lens.terms": "Shake · payee {payee} · claimBps {claim} → nextClaimBps {next} · подписано ключом ссылки в этой вкладке",
  "pass.lens.read": "Прочитано из записанной ссылки · shakes {shakes} · форма {shape}",
};

export default ru;
