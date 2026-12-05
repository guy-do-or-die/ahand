import type en from "./en";

// The consent page's words in Russian: the same keys as en.ts, checked by the type. Speaks as «вы».
const ru: Record<keyof typeof en, string> = {
  "consent.title": "Это я",
  "consent.why": "Вас ищут через aHand. Подтвердив здесь, вы говорите, что ответ дали вы или с вашего согласия. Деньги это не двигает.",
  "consent.badLink": "Ссылка неполная. Попросите того, кто её прислал, отправить её целиком.",
  "consent.name.label": "Ваше имя в ENS",
  "consent.name.hint": "Имя, которое вы держите, например alex.eth.",
  "consent.text.label": "Вы подтверждаете этот текст",
  "consent.connect": "Войти аккаунтом вашего имени",
  "consent.sign": "Подтвердить",
  "consent.signing": "Подтвердите в своём аккаунте…",
  "consent.rejected": "Вы отказались. Ничего не подтверждено.",
  "consent.failed": "Не получилось подтвердить. Ничего не подтверждено.",
  "consent.match": "Подтверждение совпадает с адресом вашего имени.",
  "consent.mismatch": "Ваше имя указывает на другой адрес. Подтвердите тем аккаунтом.",
  "consent.unread": "Сейчас не удалось сверить имя. Подтверждение всё равно ниже.",
  "consent.code": "Отправьте это тому, кто отвечает",
  "consent.lens": "personal_sign · {address} · addr({name}) {addr} · блок mainnet {block}",
  "consent.give.rule": "Условие этой руки: ответ, который подтвердил человек, которого ищут.",
  "consent.give.link": "Страница, где они подтверждают",
  "consent.give.needAccount": "Их подтверждение привязано к вашему входу. Войдите, чтобы получить страницу.",
  "consent.give.paste": "Их подтверждение, если оно есть",
  "consent.give.bad": "Это не подтверждение.",
};

export default ru;
