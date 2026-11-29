import type en from "./en";

// The whitepaper screen's words in Russian: the same keys as en.ts, checked by the type.
// The paper's own text is not here: it is docs/whitepaper/whitepaper.ru.md, built into content.ru.ts.
const ru: Record<keyof typeof en, string> = {
  "paper.draft": "[ЧЕРНОВИК]",
  "paper.meta": "Версия {version} · {date}",
  "paper.pdf": "Скачать PDF",
  "paper.abstract": "Аннотация",
  "paper.contents": "Содержание",
};

export default ru;
