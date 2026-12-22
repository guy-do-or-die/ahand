import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { i18n } from "@lingui/core";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";

/**
 * The header while a kept session is let back in: the mark's place says the account is on its way,
 * and nothing else stands there that the header has in no other state.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

let Header: typeof import("./Shell").Header;
let setComingBack: typeof import("../wallet/who").setComingBack;
let TID: typeof import("../testids").TID;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18302/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
  ({ Header } = await import("./Shell"));
  ({ setComingBack } = await import("../wallet/who"));
  ({ TID } = await import("../testids"));
});

afterAll(async () => {
  setComingBack(false);
  await GlobalRegistrator.unregister();
});

/** Drawn as the browser draws it: the server's markup never has anybody coming back. */
async function header(): Promise<HTMLElement> {
  const box = document.createElement("div");
  const root = createRoot(box);
  await act(async () => {
    root.render(<Header />);
    // The header asks the device whether it passed hands on: let that answer land inside the act.
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  const drawn = box.cloneNode(true) as HTMLElement;
  await act(async () => root.unmount());
  return drawn;
}

describe("the header's viewer", () => {
  test("with nobody in, it offers the way in and no waiting sign", async () => {
    setComingBack(false);
    const box = await header();
    expect(box.querySelector(`[data-testid="${TID.shell.logIn}"]`)).not.toBeNull();
    expect(box.querySelector(`[data-testid="${TID.shell.comingBack}"]`)).toBeNull();
  });

  test("while a kept session is let back in, the mark's place says so, with no way in and no language switch", async () => {
    setComingBack(true);
    const box = await header();
    const wait = box.querySelector(`[data-testid="${TID.shell.comingBack}"]`)!;
    expect(wait.getAttribute("role")).toBe("status");
    expect(wait.getAttribute("aria-label")).toBe("Opening your account…");
    expect(wait.querySelectorAll(".ah-chat__writing i").length).toBe(3);
    expect(wait.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(box.querySelector(`[data-testid="${TID.shell.logIn}"]`)).toBeNull();
    expect(box.querySelector(".ah-lang")).toBeNull();
  });
});
