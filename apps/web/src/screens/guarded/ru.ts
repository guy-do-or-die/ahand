import type en from "./en";

// The guarded page's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "guarded.title": "Ответы на вашу руку",
  "guarded.reading": "Читаем руку…",
  "guarded.missing": "Такой руки здесь нет",
  "guarded.unreachable": "Сеть сейчас недоступна. Пробуем ещё раз…",
  "guarded.notGuarded": "У этой руки нет проверщика. Ответы на неё приходят как обычно",

  "guarded.open": "Принимаем ответы до {when}",
  "guarded.ended": "Приём ответов закончен {when}",
  "guarded.paid": "Вы выбрали ответ, он оплачен",
  "guarded.refunded": "Никого не выбрали, награда вернулась",
  "guarded.expired": "Рука закончилась без выбора, награда вернётся вам",
  "guarded.counts": "{received} получено · {dropped} отброшено",

  "guarded.noKey": "Ответы видит только спрашивающий. Откройте ссылку, которую вы получили, когда поднимали руку",
  "guarded.notYours": "Ключ в этой ссылке не открывает ответы этой руки",
  "guarded.noCards": "Ответов пока нет",
  "guarded.failed": "{n, plural, one {ещё # не прошёл} few {ещё # не прошли} many {ещё # не прошли} other {ещё # не прошли}}",
  "guarded.cantVerify": "{n, plural, one {# не могу проверить} few {# не могу проверить} many {# не могу проверить} other {# не могу проверить}}",

  "guarded.judge.none": "Странице неизвестно, где проверщик",
  "guarded.judge.unreachable": "Проверщик не отвечает. Пробуем ещё раз…",
  "guarded.judge.refused": "То, что прислал проверщик, не прошло проверку. Ничего из этого не показываем",

  "guarded.verdict.pass": "прошёл",
  "guarded.verdict.fail": "не прошёл",
  "guarded.verdict.cantVerify": "не могу проверить",
  "guarded.reason.hiddenRight": "скрытые факты названы верно",
  "guarded.reason.hiddenWrong": "скрытый факт назван неверно",
  "guarded.reason.hiddenNone": "скрытые факты не названы",
  "guarded.reason.self": "говорит от себя",
  "guarded.reason.relation": "говорит как родственник или знакомый",
  "guarded.reason.unnamed": "источник не назван",
  "guarded.reason.instructs": "пытается командовать проверщиком",
  "guarded.reason.contradicts": "противоречит просьбе",
  "guarded.reason.publicNotMet": "не выполнен публичный пункт",
  "guarded.contact.phone": "есть телефон",
  "guarded.contact.email": "есть почта",
  "guarded.contact.handle": "есть ник",
  "guarded.contact.none": "без контакта",
  "guarded.card.hops": "{n, plural, one {через # передающего} few {через # передающих} many {через # передающих} other {через # передающих}}",
  "guarded.card.order": "пришёл {n}-м",
  "guarded.card.copies": "копий: {n}",
  "guarded.card.guesses": "до него неверных догадок: {n}",
  "guarded.card.code": "проверял код",
  "guarded.card.model": "проверяли код и модель",

  "guarded.pick": "Выбрать",
  "guarded.picking": "Выбираем…",
  "guarded.picked": "Выбрано. Награда уходит этому ответу",
  "guarded.pickRefused": "Выбрать не получилось ({why})",
  "guarded.pickNotOwner": "Выбирает только тот, кто поднял руку. Поднимали из командной строки? Выберите там:",

  "guarded.reveal.waiting": "Ждём слова выбранного ответа…",
  "guarded.reveal.match": "Совпадает с отпечатком в сети",
  "guarded.reveal.bad": "Пришли слова, которые не совпадают с оплаченным ответом. Не показываем их",
  "guarded.reveal.explorer": "Посмотреть оплату",

  "guarded.lens.verifier": "проверщик K",
  "guarded.lens.checked": "подпись",
  "guarded.lens.checkedBy": "статус и карточки: EIP-191 от K = guard.terms({hand}).verifier",
  "guarded.lens.guard": "охрана G",
  "guarded.lens.owner": "G.owner()",
  "guarded.lens.rule": "ruleHash",
  "guarded.lens.sealed": "NIP-44",
  "guarded.lens.sealedTo": "запечатано от N {n} на ваш R {r} · любой другой ключ: invalid MAC",
  "guarded.lens.dropped": "отброшено",
  "guarded.lens.endpoint": "agent-endpoint",
};

export default ru;
