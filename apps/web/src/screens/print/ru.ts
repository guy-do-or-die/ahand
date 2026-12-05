import type en from "./en";

// The print screen's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "print.title": "Печать",
  "print.lead": "Карточка на стену или бирка на посылку. В коде вся ссылка: кто отсканирует, сможет передать её дальше.",
  "print.none": "Откройте печать из QR-кода своей ссылки или вставьте ссылку сюда.",
  "print.paste.label": "Ваша ссылка",
  "print.paste.open": "Открыть",
  "print.notLive": "Эту не напечатать: на бумагу идёт только ссылка, которую ещё можно передать дальше.",
  "print.checking": "Проверяем ссылку…",

  "print.format": "Размер",
  "print.format.tag": "Бирка · 85 × 55 мм",
  "print.format.card": "Карточка · A6",
  "print.tooDense": "Слишком плотно для маленькой печати. Покажите с экрана.",
  "print.onScreen": "С экрана",
  "print.go": "Напечатать",
  "print.scan": "Отсканируйте, чтобы помочь или передать дальше",
  "print.reward": "Награда {amount}",
  "print.noWords": "Кто-то поднял руку",
  "print.secret": "У кого эта бумага, у того и ссылка. Вешайте её только там, где не жалко выложить саму ссылку.",
  "print.how": "Как выбран размер",
  "print.lens.code": "QR v{version} · {modules}×{modules} · L · цифр: {digits} · передач: {shakes}",
  "print.lens.rule": "модуль ≥ 31 мм / 77 = {min} мм (v13 на бирке) · 3 точки при {dpi} dpi",
  "print.lens.tag": "бирка: 31 мм / ({modules} + 8) = {mm} мм",
  "print.lens.card": "карточка: 50 мм / ({modules} + 8) = {mm} мм",

  "print.receipt.title": "Квитанция",
  "print.receipt.lead": "Все выплаты — по записям самой сети. Код ведёт к паспорту руки.",
  "print.receipt.open": "Эта рука ещё открыта: квитанции пока нет.",
  "print.receipt.scan": "Отсканируйте, чтобы проверить всё заново.",
  "print.receipt.verify": "Проверить без всякого сайта, из копии кода:",
  "print.receipt.unknown": "Эта рука в сети, которую этот сайт не читает. Ничего не открыто.",
  "print.header": "Квитанция · рука №{id}",
  "print.closed.thanked": "Спасибо сказано {date}, блок {block}",
  "print.closed.refunded": "Награда вернулась поднявшему руку {date}, блок {block}",
  "print.raiser": "Поднял руку: {who}",
  "print.receipt.mark": "aHand · сеть {chain}",
  "print.question.none": "Вопрос есть только в самой ссылке руки. Чтобы он попал на квитанцию, сначала откройте эту ссылку здесь, в этой же вкладке.",
};

export default ru;
