import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { i18n } from "@lingui/core";
import { renderToStaticMarkup } from "react-dom/server";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";
import ru from "../i18n/common/ru";
import withoutUs from "../screens/without-us/en";
import withoutUsRu from "../screens/without-us/ru";

/**
 * A kept copy whose network is silent: under the failure line one plain link to where another
 * network address is typed. The site draws nothing. The browser half, with the build's network
 * cut off, is tests/e2e/smoke/copy-silent.spec.ts.
 */

let OtherNetwork: typeof import("./OtherNetwork").OtherNetwork;
let TID: typeof import("../testids").TID;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18302/" });
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
  ({ OtherNetwork } = await import("./OtherNetwork"));
  ({ TID } = await import("../testids"));
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const draw = (copy: boolean) => new DOMParser().parseFromString(renderToStaticMarkup(<OtherNetwork copy={copy} />), "text/html");

describe("the way to another network address, in a kept copy only", () => {
  test("a copy draws one link to /without-us, in the words of the field it leads to", () => {
    const links = draw(true).querySelectorAll("a");
    expect(links).toHaveLength(1);
    const link = links[0]!;
    expect(link.getAttribute("href")).toBe("/without-us");
    expect(link.getAttribute("data-testid")).toBe(TID.shell.otherNetwork);
    expect(link.textContent).toBe("Enter another network address");
  });

  test("the site draws nothing", () => {
    expect(draw(false).body.innerHTML).toBe("");
  });

  test("the words say network address as the field does, never RPC, with no full stop", () => {
    expect(common["common.otherNetwork"].toLowerCase()).toContain(withoutUs["without-us.rpc.title"].toLowerCase());
    expect(ru["common.otherNetwork"].toLowerCase()).toContain(withoutUsRu["without-us.rpc.title"].toLowerCase());
    for (const words of [common["common.otherNetwork"], ru["common.otherNetwork"]]) expect(words).not.toMatch(/RPC|https?:|\.$/);
  });

  test("the hand, waiting and thank screens put it under their line that the network does not answer", () => {
    const screens = join(import.meta.dir, "../screens");
    for (const file of ["hand/Unreachable.tsx", "hand/index.tsx", "waiting/index.tsx", "thank/index.tsx"]) {
      expect(readFileSync(join(screens, file), "utf8"), file).toContain("<OtherNetwork />");
    }
  });
});
