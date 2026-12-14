import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Ambient } from "./ambient";
import { MoneyInput } from "./MoneyInput";

/** The amount field's markup, its limit of 5 already passed. */
const draw = (lang: "en" | "ru", listed?: boolean) =>
  renderToStaticMarkup(
    <Ambient lang={lang} lens={false}>
      <MoneyInput label="Amount" decimals={6} initial={7_000_000n} max={5_000_000n} onReading={() => undefined} {...(listed === undefined ? {} : { listed })} />
    </Ambient>,
  );

test("an amount of a listed token is asked in dollars", () => {
  expect(draw("en")).toContain('<span aria-hidden="true">$</span>');
  expect(draw("en")).toContain("At most $5.");
});

test("an amount of a token the build does not list is asked in units, with no dollar sign anywhere", () => {
  expect(draw("en", false)).not.toContain("$");
  expect(draw("en", false)).toContain('<span aria-hidden="true">units</span>');
  expect(draw("en", false)).toContain("At most 5 units.");
  expect(draw("ru", false)).not.toContain("$");
  expect(draw("ru", false)).toContain("ед.");
});
