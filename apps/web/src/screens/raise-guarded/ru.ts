import type en from "./en";

// Слова /raise/guarded по-русски: те же ключи, что в en.ts, проверены типом.
const ru: Record<keyof typeof en, string> = {
  "raise-guarded.entry": "Поднять руку с модератором",
  "raise-guarded.nav.label": "Разделы этого экрана",
  "raise-guarded.what.hint": "Эти слова читают помощники. Не пишите в них ответы на контрольный вопрос.",
  "raise-guarded.what.tooLong": "Эти слова слишком длинные для модератора.",
  "raise-guarded.check.label": "Контрольный вопрос",
  "raise-guarded.check.hint": "Факты, которые знает только нужный помощник. Их видит только модератор.",
  "raise-guarded.check.kind": "Какой факт",
  "raise-guarded.check.add": "Добавить второй факт",
  "raise-guarded.check.remove": "Убрать этот факт",
  "raise-guarded.check.none": "Заполните контрольный вопрос.",
  "raise-guarded.check.tooLong": "Факт — не длиннее 32 знаков.",
  "raise-guarded.check.inQuestion": "Ваши слова выдают ответ на контрольный вопрос.",
  "raise-guarded.learn.label": "Что ещё проверит модератор",
  "raise-guarded.until.label": "Приём ответов",
  "raise-guarded.until.days": "{n, plural, one {# день} few {# дня} many {# дней} other {# дня}}",
  "raise-guarded.until.line": "До {when}",
  "raise-guarded.auto.label": "Если до срока вы не скажете спасибо",
  "raise-guarded.auto.on": "Модератор скажет спасибо лучшему ответу",
  "raise-guarded.auto.off": "Спасибо никто не получит",
  "raise-guarded.working": "Поднимаем вашу руку с модератором",
  "raise-guarded.steps.rule": "Передаём контрольный вопрос модератору",
  "raise-guarded.up.title": "Ваша рука поднята",
  "raise-guarded.up.live": "Ссылка для помощников",
  "raise-guarded.up.page": "Ваша страница с ответами",
  "raise-guarded.up.pageLine": "Ответы открывает только эта ссылка. Не отдавайте её никому.",
  "raise-guarded.up.lens.hand": "рука {id} · guard {guard} · модератор K {k}",
  "raise-guarded.error.mod": "Модератор не отвечает. Ничего не отправлено.",
  "raise-guarded.error.otherMod": "Это не тот модератор, с которым работает сайт. Ничего не отправлено.",
  "raise-guarded.error.short": "На вашем счёте меньше награды. Ничего не отправлено.",
  "raise-guarded.error.send": "Рука не поднялась.",
  "raise-guarded.error.rule": "Рука поднята, но модератор не принял контрольный вопрос.",
  "raise-guarded.rule.again": "Отправить ещё раз",
};

export default ru;
